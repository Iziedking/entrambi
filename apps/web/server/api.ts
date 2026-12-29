// The web server's routes. Every input is checked here before it is used.
import { createReadStream, existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIPv6 } from "node:net";
import { extname, join, normalize } from "node:path";
import type { Input, Reply } from "@entrambi/core";
import type { Step } from "@entrambi/core/approve";
import { Missing, type Payments } from "./payments.ts";
import { heard, lastWords, Passes, toTwiml, type PhoneLine } from "./twilio.ts";
import { Sorry, type Act, type Side, type View, type Visit } from "./visit.ts";

/** What the routes need from a visit. */
export interface Demo {
  readonly id: string;
  /** The part of the address that joins a real phone to this demo. */
  readonly phoneKey: string;
  /** Nobody uses it any more, so its place is free. */
  over(now?: number): boolean;
  call(side: Side, call: string, step: number, input: Input): Promise<Reply>;
  dial: Visit["dial"];
  find: Visit["find"];
  say: Visit["say"];
  bank: Visit["bank"];
  realCall: Visit["realCall"];
  act(act: Act, code: string): void;
  makeWallet: Visit["makeWallet"];
  ask: Visit["ask"];
  approve: Visit["approve"];
  view(): View;
}
export type Pay = Pick<Payments, "create" | "view" | "wallet" | "walletReady" | "payAbroad" | "arrive" | "ask" | "approve" | "refund" | "steal">;
export interface Options {
  start(): Demo;
  /** Payment requests, shared by everyone who has the link. */
  payments: Pay;
  dist: string;
  onError(e: unknown): void;
  /** Without this there is no real phone. */
  phone?: PhoneLine;
  clock?: () => number;
  perHour?: number;
  most?: number;
}

const MAX_BODY = 4096, MAX_SIGNED = 24_000, MAX_FORM = 16_000, HOUR = 3600_000, MOST_FALSE_CALLS = 5;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml", ".png": "image/png",
};
const PAGES = new Set(["/", "/app", "/demo", "/shop", "/new"]), PAYMENT = "[\\w-]{16}";
/** Any website may ask about a payment. No cookie or key is involved. */
const OPEN = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type" };
const SAFETY = {
  "content-security-policy": "default-src 'self'; connect-src 'self' https://soroban-testnet.stellar.org; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};

class Bad extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function read(req: IncomingMessage, type: string, most: number): Promise<string> {
  if (!req.headers["content-type"]?.startsWith(type)) throw new Bad(415, `Send ${type}.`);
  let text = "";
  for await (const part of req.setEncoding("utf8")) {
    text += part;
    if (text.length > most) throw new Bad(413, "That is too long.");
  }
  return text;
}

async function body(req: IncomingMessage, most = MAX_BODY): Promise<Record<string, unknown>> {
  const text = await read(req, "application/json", most);
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* answered below */ }
  throw new Bad(400, "That is not a JSON object.");
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], name: string): T {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
  throw new Bad(400, `Unknown ${name}.`);
}
const words = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : undefined);

function stepOf(id: unknown, step: unknown): { session: string; at: number } {
  const session = words(id, 40);
  if (!session || typeof step !== "number" || !Number.isInteger(step) || step < 0 || step > 50) throw new Bad(400, "That step is not right.");
  return { session, at: step };
}

/** Caddy runs on the same machine and adds the visitor's address last. Nobody else is believed. */
export function visitorOf(remote: string | undefined, forwarded: string | undefined): string {
  const local = remote !== undefined && /^(::1|(::ffff:)?(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.))/.test(remote);
  return network((local && forwarded?.split(",").at(-1)?.trim()) || remote || "unknown");
}

/** One IPv6 customer has a whole /64 of addresses, so all of them count as one. */
function network(address: string): string {
  const old = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (old) return old;
  if (!isIPv6(address)) return address;
  const [head = "", tail] = address.toLowerCase().split("%")[0]!.split("::");
  const left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${all.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export function api(o: Options): Server {
  const clock = o.clock ?? Date.now, demos = new Map<string, Demo>(), started = new Map<string, number[]>();

  const start = (visitor: string): Demo => {
    const now = clock();
    for (const [id, d] of demos) if (d.over(now)) demos.delete(id);
    for (const [who, times] of started) if (now - times.at(-1)! > HOUR) started.delete(who);
    const recent = (started.get(visitor) ?? []).filter((t) => now - t < HOUR);
    if (recent.length >= (o.perHour ?? 20)) throw new Bad(429, "You have started many demos. Please wait an hour.");
    if (demos.size >= (o.most ?? 200)) throw new Bad(503, "Many people are using the demo. Please try again soon.");
    started.set(visitor, [...recent, now]);
    const demo = o.start();
    demos.set(demo.id, demo);
    return demo;
  };

  const who = (req: IncomingMessage) => visitorOf(req.socket.remoteAddress, String(req.headers["x-forwarded-for"] ?? "") || undefined);
  /** Where people open this server, for the link in an answer. */
  const home = (req: IncomingMessage) => {
    const host = String(req.headers.host ?? ""), secure = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]!.trim() === "https";
    return /^[\w.-]+(:\d+)?$/.test(host) ? `${secure ? "https" : "http"}://${host}` : "";
  };

  /** For shops and other systems: make a payment request, and ask if the money is there. */
  const open = async (req: IncomingMessage, path: string): Promise<[number, unknown]> => {
    const id = new RegExp(`^/v1/payments/(${PAYMENT})$`).exec(path)?.[1];
    const made = path === "/v1/payments" && req.method === "POST" ? await o.payments.create(await body(req), who(req)) : null;
    if (!made && !(id && req.method === "GET")) throw new Bad(404, "There is nothing here.");
    const view = made ?? await o.payments.view(id!);
    return [made ? 201 : 200, { ...view, pay_url: `${home(req)}/pay/${view.id}` }];
  };

  /** The buyer's steps on a payment page. The buyer's device signs, and our server only passes it on. */
  const pay = async (req: IncomingMessage, id: string): Promise<[number, unknown]> => {
    const b = await body(req, MAX_SIGNED), text = (v: unknown) => words(v, MAX_SIGNED) ?? "", wallet = words(b.wallet, 56) ?? "", visitor = who(req);
    const step = () => oneOf<Step>(b.step, ["lock", "release"], "step");
    switch (oneOf(b.do, ["wallet", "wallet-ready", "pay-abroad", "arrive", "ask", "approve", "refund", "steal"], "step")) {
      case "wallet": return [200, await o.payments.wallet(id, wallet, visitor, b.empty === true)];
      case "wallet-ready": return [200, await o.payments.walletReady(id, wallet, text(b.tx))];
      case "pay-abroad": return [200, await o.payments.payAbroad(id, wallet, visitor)];
      case "arrive": return [200, await o.payments.arrive(id, wallet, words(b.chain, 20) ?? "", words(b.hash, 66) ?? "")];
      case "ask": return [200, await o.payments.ask(id, step(), wallet, visitor)];
      case "approve": return [200, await o.payments.approve(id, step(), wallet, text(b.entry), visitor)];
      case "refund": return [200, await o.payments.refund(id, visitor)];
      case "steal": return [202, await o.payments.steal(id, visitor)];
    }
  };

  const route = async (req: IncomingMessage, path: string): Promise<[number, unknown]> => {
    const paying = new RegExp(`^/api/pay/(${PAYMENT})$`).exec(path)?.[1];
    if (paying && req.method === "POST") return pay(req, paying);
    if (path === "/api/health" && req.method === "GET") return [200, { ok: true }];
    if (path === "/api/visit" && req.method === "POST") {
      const demo = start(who(req));
      return [201, { visit: demo.id, view: demo.view() }];
    }
    const demo = demos.get(String(req.headers["x-visit"] ?? ""));
    if (path === "/api/visit" && req.method === "GET") {
      if (!demo) throw new Bad(404, "This demo has ended. Start a new one.");
      return [200, demo.view()];
    }
    if (req.method === "POST" && path === "/api/fingerprint") {
      if (!demo) throw new Bad(404, "This demo has ended. Start a new one.");
      const b = await body(req, MAX_SIGNED), what = oneOf(b.do, ["wallet", "ask", "approve"], "step"), text = (v: unknown) => words(v, MAX_SIGNED) ?? "";
      if (what === "wallet") {
        if (!Array.isArray(b.auth) || b.auth.length > 3) throw new Bad(400, "That request is not right.");
        return [200, await demo.makeWallet(text(b.func), b.auth.map(text))];
      }
      const step = oneOf<Step>(b.step, ["lock", "release"], "step");
      return [200, what === "ask" ? await demo.ask(step, words(b.code, 6) ?? "") : await demo.approve(step, text(b.entry))];
    }
    if (req.method === "POST" && (path === "/api/trader" || path === "/api/bank" || path === "/api/dial/step")) {
      if (!demo) throw new Bad(404, "This demo has ended. Start a new one.");
      const b = await body(req);
      if (path === "/api/bank") return [200, { ...demo.bank(words(b.account, 10) ?? "", b.link === true), view: demo.view() }];
      if (path === "/api/trader") {
        const number = words(b.number, 6) ?? "";
        if (oneOf(b.do, ["find", "say"], "step") === "find") return [200, demo.find(number)];
        const found = await demo.say(number, b.deal && typeof b.deal === "object" ? b.deal as Record<string, unknown> : {});
        return [200, { found, view: demo.view() }];
      }
      const { session, at } = stepOf(b.session, b.step), reply = await demo.dial(session, at, words(b.keys, 40) ?? "");
      return [200, { reply, view: demo.view() }];
    }
    if (req.method === "POST" && (path === "/api/call/step" || path === "/api/act")) {
      if (!demo) throw new Bad(404, "This demo has ended. Start a new one.");
      const b = await body(req);
      if (path === "/api/act") {
        demo.act(oneOf(b.act, ["lock", "release", "steal", "late", "fund"], "action"), words(b.code, 6) ?? "");
        return [202, demo.view()];
      }
      const side = oneOf(b.side, ["farmer", "trader"], "phone"), { session, at } = stepOf(b.call, b.step);
      const input: Input = {}, speech = words(b.speech, 600), keys = words(b.keys, 12);
      if (speech) input.speech = speech;
      if (keys) input.keys = keys;
      const reply = await demo.call(side, session, at, input);
      return [200, { reply, view: demo.view() }];
    }
    throw new Bad(404, "There is nothing here.");
  };

  const passes = new Passes(), falseCalls = new WeakMap<Demo, number>();
  /**
   * One step of a real phone call. The address is not a secret. The first step
   * needs a call that Twilio says is live, and each later one needs its pass.
   * The log never holds an address, a pass, a phone number or anything said.
   */
  const phone = async (req: IncomingMessage, key: string, step: number, pass: string | undefined): Promise<string> => {
    if (!o.phone || req.method !== "POST") throw new Bad(404, "There is nothing here.");
    const { call, input } = heard(new URLSearchParams(await read(req, "application/x-www-form-urlencoded", MAX_FORM)));
    const demo = [...demos.values()].find((d) => d.phoneKey === key);
    if (!demo) {
      o.onError(new Error(`a phone request came at step ${step} for a demo that has ended`));
      return lastWords("This demo has ended. Please start a new one on the page.");
    }
    const note = (why: string) => o.onError(new Error(`a phone request was refused at step ${step}: ${why}`));
    const refuse = (why: string): never => {
      note(why);
      throw new Bad(403, "Only a live call can use this.");
    };
    let caller = call, rang = false;
    if (step > 0) {
      if (!passes.right(pass, key, call, step)) return refuse(pass ? "wrong pass" : "no pass");
    } else {
      // Counted before asking, so that nobody can make us ask Twilio without end.
      const tries = falseCalls.get(demo) ?? 0;
      if (tries >= MOST_FALSE_CALLS) return refuse("too many false calls");
      falseCalls.set(demo, tries + 1);
      const live = await o.phone.lookUp(call);
      if ("why" in live) {
        if (!live.ourSide) return refuse(live.why);
        note(live.why);
        return lastWords("We could not check this call. Do not load, and do not unload. Please call again.");
      }
      falseCalls.set(demo, falseCalls.get(demo)! - 1);
      ({ person: caller, rang } = live);
    }
    try {
      const reply = await demo.realCall(call, step, input, caller, rang);
      return toTwiml(reply, `${o.phone.origin}/api/phone/${key}/${reply.step}/${passes.make(key, call, reply.step)}`);
    } catch (e) {
      if (!(e instanceof Sorry)) o.onError(e);
      return lastWords(e instanceof Sorry ? e.message : "Something went wrong on our side. Do not load, and do not unload. Please call again.");
    }
  };

  const file = (path: string, res: ServerResponse) => {
    const page = PAGES.has(path) || new RegExp(`^/pay/${PAYMENT}$`).test(path), inside = page ? "index.html" : normalize(path).replace(/^[/\\]+/, "");
    const full = join(o.dist, inside), type = TYPES[extname(full)];
    if (inside.startsWith("..") || !type || !existsSync(full)) {
      res.writeHead(404, { ...SAFETY, "content-type": "text/plain; charset=utf-8" }).end("There is nothing here.");
      return;
    }
    res.writeHead(200, { ...SAFETY, "content-type": type, "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" });
    createReadStream(full).pipe(res);
  };

  // A web front such as Caddy uses a quiet connection again for up to two minutes. If we closed it first, that request would be lost.
  return createServer({ keepAliveTimeout: 150_000 }, (req, res) => {
    let path: string;
    try { path = decodeURIComponent(new URL(req.url ?? "/", "http://local").pathname); } catch { path = "/api/bad"; }
    const isOpen = path.startsWith("/v1/");
    if (isOpen && req.method === "OPTIONS") { res.writeHead(204, { ...SAFETY, ...OPEN }).end(); return; }
    if (!path.startsWith("/api/") && !isOpen) {
      if (req.method === "GET" || req.method === "HEAD") return file(path, res);
      path = "/api/bad";
    }
    const answer = (status: number, value: unknown) =>
      res.writeHead(status, { ...SAFETY, ...(isOpen ? OPEN : {}), "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(value));
    const failed = (e: unknown) => {
      if (e instanceof Bad) return answer(e.status, { error: e.message });
      if (e instanceof Missing) return answer(404, { error: e.message });
      if (e instanceof Sorry) return answer(isOpen ? 400 : 409, { error: e.message });
      o.onError(e);
      return answer(500, { error: "Something went wrong on our side. Please try again." });
    };
    const real = /^\/api\/phone\/([\w-]{10,40})\/(\d{1,2})(?:\/([\w-]{1,200}))?$/.exec(path);
    if (real) {
      phone(req, real[1]!, Number(real[2]), real[3]).then((twiml) => {
        res.writeHead(200, { ...SAFETY, "content-type": "text/xml; charset=utf-8", "cache-control": "no-store" }).end(twiml);
      }, failed);
      return;
    }
    (isOpen ? open : route)(req, path).then(([status, value]) => answer(status, value), failed);
  });
}
