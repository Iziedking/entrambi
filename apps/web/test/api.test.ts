import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { connect, type AddressInfo } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { api, visitorOf, type Demo, type Options, type Pay } from "../server/api.ts";
import { Missing } from "../server/payments.ts";
import { Sorry, type View } from "../server/visit.ts";

const root = mkdtempSync(join(tmpdir(), "entrambi-web-")), dist = join(root, "dist");
mkdirSync(join(dist, "assets"), { recursive: true });
writeFileSync(join(dist, "index.html"), "<title>Entrambi</title>");
writeFileSync(join(dist, "assets", "app.js"), "1");
writeFileSync(join(root, "keys.js"), "secret");

const LINK = "abcdefghij_-0123";
/** Payment requests that only write down what they were asked. */
function pay(calls: unknown[][]): Pay {
  const view = async (...a: unknown[]) => { calls.push(["view", ...a]); if (a[0] !== LINK) throw new Missing("There is no payment with that ID."); return { id: LINK, status: "waiting" } as never; };
  const note = (name: string) => async (...a: unknown[]) => { calls.push([name, ...a]); return { ok: true } as never; };
  return {
    view, create: async (...a) => { calls.push(["create", ...a]); if (a[0].amount === 0) throw new Sorry("Bad amount."); return { id: LINK, status: "waiting" } as never; },
    wallet: note("wallet"), walletReady: note("ready"), ask: note("ask"), approve: note("approve"), refund: note("refund"), payAbroad: note("abroad"), arrive: note("arrive"), steal: note("steal"),
  };
}

async function serve(t: TestContext, over: Partial<Options> = {}) {
  const gone = { yes: false }, calls: unknown[][] = [], problems: unknown[] = [];
  let n = 0;
  const server = api({
    dist, onError: (e) => problems.push(e), payments: pay(calls), ...over,
    start: (): Demo => ({
      id: `visit-${++n}`, phoneKey: `phone-key-${n}`, over: () => gone.yes,
      call: async (...a) => { calls.push(a); if (a[1] === "boom") throw new Error("secret words"); return { step: 1, say: "hello", expect: "end" }; },
      realCall: async (...a) => { calls.push(a); if (a[0] === "CAboom") throw new Error("secret words"); return { step: a[1] + 1, say: "Say <it> & go", expect: a[1] ? "end" : "either", keys: 6 }; },
      dial: async (...a) => { calls.push(["dial", ...a]); return { step: a[1] + 1, say: "menu", expect: "keys" }; },
      find: (...a) => { calls.push(["find", ...a]); return { number: a[0] }; },
      say: async (...a) => { calls.push(["say", ...a]); return { is: "unknown" }; },
      bank: (...a) => { calls.push(["bank", ...a]); return { name: "Ada Test", bank: "Practice Bank" } as never; },
      act: (...a) => { calls.push(a); if (a[0] === "steal") throw new Sorry("Lock first."); },
      makeWallet: async (...a) => { calls.push(["wallet", ...a]); return { wallet: "C", hash: "h", ledger: 1 }; },
      ask: async (...a) => { calls.push(["ask", ...a]); return {} as never; },
      approve: async (...a) => { calls.push(["approve", ...a]); return {}; },
      view: () => ({ ready: true }) as unknown as View,
    }),
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, value: unknown, headers: Record<string, string> = {}) =>
    fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof value === "string" ? value : JSON.stringify(value) });
  const begin = async () => ((await (await post("/api/visit", {})).json()) as { visit: string }).visit;
  return { url, post, begin, calls, problems, gone };
}

test("a call step needs a visit and a sensible input", async (t) => {
  const { post, begin, calls } = await serve(t);
  const step = { side: "farmer", call: "a", step: 0 };
  assert.equal((await post("/api/call/step", step)).status, 404);
  const h = { "x-visit": await begin() };
  assert.equal((await post("/api/call/step", { ...step, speech: "x".repeat(900), keys: "1", extra: 1 }, h)).status, 200);
  assert.deepEqual(calls[0], ["farmer", "a", 0, { speech: "x".repeat(600), keys: "1" }]);
  for (const bad of [{ side: "thief" }, { step: -1 }, { step: 1.5 }, { step: "0" }, { call: "" }, { call: 7 }]) {
    assert.equal((await post("/api/call/step", { ...step, ...bad }, h)).status, 400);
  }
  assert.equal(calls.length, 1);
});

test("the dial code, the trader's form and the bank need a visit and sensible input", async (t) => {
  const { post, begin, calls } = await serve(t), good: [string, object][] = [
    ["/api/dial/step", { session: "a", step: 0, keys: "1" }], ["/api/trader", { do: "find", number: "123456" }],
    ["/api/trader", { do: "say", number: "123456", deal: { item: "maize" } }], ["/api/bank", { account: "0000000102", link: true }],
  ];
  for (const [path, body] of good) assert.equal((await post(path, body)).status, 404, path);
  const h = { "x-visit": await begin() };
  for (const [path, body] of good) assert.equal((await post(path, body, h)).status, 200, path);
  assert.deepEqual(calls.map((c) => c[0]), ["dial", "find", "say", "bank"]);
  for (const [path, body] of [["/api/dial/step", { session: "", step: 0 }], ["/api/dial/step", { session: "a", step: -1 }], ["/api/trader", { do: "steal", number: "123456" }], ["/api/dial/step", { session: 7, step: 0 }]] as const) {
    assert.equal((await post(path, body, h)).status, 400, JSON.stringify(body));
  }
  assert.equal(calls.length, 4);
  // Anything that is not text counts as empty, which no deal and no account has.
  await post("/api/trader", { do: "find", number: 5 }, h);
  await post("/api/trader", { do: "say", number: "123456", deal: "x" }, h);
  await post("/api/bank", { account: 5, link: "yes" }, h);
  assert.deepEqual(calls.slice(4), [["find", ""], ["say", "123456", {}], ["bank", "", false]]);
});

test("fingerprint steps need a visit, a known step and a limited size", async (t) => {
  const { post, begin, calls } = await serve(t), path = "/api/fingerprint";
  assert.equal((await post(path, { do: "ask", step: "lock" })).status, 404);
  const h = { "x-visit": await begin() };
  for (const bad of [{ do: "steal" }, { do: "ask", step: "refund" }, { do: "approve" }, { do: "wallet", func: "a" }, { do: "wallet", func: "a", auth: ["1", "2", "3", "4"] }]) {
    assert.equal((await post(path, bad, h)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await post(path, { do: "approve", step: "lock", entry: "x".repeat(30_000) }, h)).status, 413);
  await post(path, { do: "wallet", func: "f", auth: ["a", 7] }, h);
  await post(path, { do: "ask", step: "lock", code: "1234567" }, h);
  await post(path, { do: "approve", step: "release", entry: "e" }, h);
  assert.deepEqual(calls, [["wallet", "f", ["a", ""]], ["ask", "lock", "123456"], ["approve", "release", "e"]]);
});

test("odd bodies are refused", async (t) => {
  const { post, begin } = await serve(t);
  const h = { "x-visit": await begin() };
  assert.equal((await post("/api/act", "{", h)).status, 400);
  assert.equal((await post("/api/act", "[]", h)).status, 400);
  assert.equal((await post("/api/act", { act: "mint" }, h)).status, 400);
  assert.equal((await post("/api/act", { act: "lock", pad: "x".repeat(5000) }, h)).status, 413);
  assert.equal((await post("/api/act", { act: "lock" }, { ...h, "content-type": "text/plain" })).status, 415);
});

test("our own problems are not described to visitors", async (t) => {
  const { post, begin, problems } = await serve(t);
  const h = { "x-visit": await begin() };
  const broken = await post("/api/call/step", { side: "farmer", call: "boom", step: 0 }, h);
  assert.equal(broken.status, 500);
  assert.doesNotMatch(await broken.text(), /secret/);
  assert.equal(problems.length, 1);
  const sorry = await post("/api/act", { act: "steal" }, h);
  assert.deepEqual([sorry.status, await sorry.json()], [409, { error: "Lock first." }]);
});

test("demos are limited for each visitor and in total", async (t) => {
  const { post, gone } = await serve(t, { perHour: 2, most: 3 });
  const from = (ip: string) => post("/api/visit", {}, { "x-forwarded-for": ip }).then((r) => r.status);
  assert.deepEqual([await from("1.1.1.1"), await from("1.1.1.1"), await from("1.1.1.1")], [201, 201, 429]);
  assert.deepEqual([await from("2.2.2.2"), await from("3.3.3.3")], [201, 503]);
  gone.yes = true; // demos that nobody uses give their place back
  assert.equal(await from("3.3.3.3"), 201);
});

test("a visitor's address is believed only from our own proxy", () => {
  assert.equal(visitorOf("127.0.0.1", "6.6.6.6, 1.2.3.4"), "1.2.3.4");
  assert.equal(visitorOf("::ffff:172.18.0.2", "1.2.3.4"), "1.2.3.4");
  assert.equal(visitorOf("8.8.8.8", "1.2.3.4"), "8.8.8.8");
  assert.equal(visitorOf(undefined, undefined), "unknown");
});

test("one IPv6 customer counts as one visitor", () => {
  const same = ["2001:db8:0:7::1", "2001:db8::7:ffff:0:0:9", "2001:0db8:0000:0007:1:2:3:4"].map((a) => visitorOf(a, undefined));
  assert.deepEqual(new Set(same), new Set(["2001:db8:0:7::/64"]));
  assert.notEqual(visitorOf("2001:db8:0:8::1", undefined), same[0]);
  assert.equal(visitorOf("127.0.0.1", "2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(visitorOf("::ffff:8.8.8.8", undefined), "8.8.8.8");
});

test("only built files are served", async (t) => {
  const { url } = await serve(t);
  const raw = (path: string) => new Promise<number>((yes) => { request(url, { path }, (r) => { r.resume(); yes(r.statusCode!); }).end(); });
  assert.deepEqual([await raw("/"), await raw("/demo"), await raw("/assets/app.js")], [200, 200, 200]);
  for (const path of ["/../keys.js", "/..%2fkeys.js", "/assets/../../keys.js", "/%2e%2e/keys.js", "/keys.js", "/nothing", "/assets", "/assets/", "/%"]) assert.equal(await raw(path), 404, path);
  const page = await fetch(`${url}/demo`);
  assert.match(page.headers.get("content-security-policy")!, /default-src 'self'/);
});

const ORIGIN = "https://demo.example";
/** A phone that knows one live call, CAlive, and counts how often Twilio is asked. */
async function phone(t: TestContext) {
  const asked: string[] = [], state = { live: true };
  const s = await serve(t, { phone: { origin: ORIGIN, lookUp: async (call) => { asked.push(call); await new Promise((r) => setTimeout(r, 40)); return call === "CAlate" ? { why: "Twilio could not be asked in time", ourSide: true } : call.startsWith("CAlive") || call === "CAboom" ? (state.live ? { person: "+2340000000", rang: call !== "CAlive-in" } : { why: "this call is over" }) : { why: "Twilio does not know this call" }; } } });
  const ring = (path: string, fields: Record<string, string>, type = "application/x-www-form-urlencoded") =>
    fetch(s.url + path.replace(ORIGIN, ""), { method: "POST", headers: { "content-type": type }, body: new URLSearchParams(fields).toString() });
  const next = async (r: Response) => /action="([^"]+)"/.exec(await r.text())![1]!;
  await s.begin();
  return { ...s, asked, state, ring, next, at: "/api/phone/phone-key-1/0" };
}

test("a live call joins the demo whose address it was given, and Twilio is asked once", async (t) => {
  const { ring, next, begin, calls, asked } = await phone(t);
  await begin();
  const first = await ring("/api/phone/phone-key-2/0", { CallSid: "CAlive", SpeechResult: "ten bags", From: "+15550100" });
  assert.deepEqual([first.status, first.headers.get("content-type")], [200, "text/xml; charset=utf-8"]);
  const step = await next(first);
  assert.match(step, /^https:\/\/demo\.example\/api\/phone\/phone-key-2\/1\/[\w-]{43}$/);
  assert.match(await (await ring(`${step}?method=POST`, { CallSid: "CAlive", Digits: "1" })).text(), /<Hangup\/>/);
  assert.deepEqual(calls, [["CAlive", 0, { speech: "ten bags" }, "+2340000000", true], ["CAlive", 1, { keys: "1" }, "CAlive", false]]);
  assert.deepEqual(asked, ["CAlive"]);
});

test("a number that calls in can be faked, so it never carries on another call", async (t) => {
  const { ring, calls, at } = await phone(t);
  await ring(at, { CallSid: "CAlive-in" });
  assert.deepEqual(calls, [["CAlive-in", 0, {}, "+2340000000", false]]);
});

test("a known address is useless without a live call", async (t) => {
  const { url, ring, calls, state, problems, at } = await phone(t);
  assert.equal((await ring(at, { CallSid: "CAmadeup" })).status, 403);
  assert.equal((await ring(at, {})).status, 403);
  state.live = false;
  assert.equal((await ring(at, { CallSid: "CAlive" })).status, 403);
  assert.equal((await ring(at, { CallSid: "CAlive" }, "text/plain")).status, 415);
  assert.equal((await ring(at, { CallSid: "CAlive", pad: "x".repeat(17_000) })).status, 413);
  assert.equal((await fetch(url + at)).status, 404);
  assert.equal(calls.length, 0);
  assert.deepEqual(problems.map(String), ["Twilio does not know this call", "Twilio does not know this call", "this call is over"].map((w) => `Error: a phone request was refused at step 0: ${w}`));
});

test("a pass works for one step of one call in one demo", async (t) => {
  const { ring, next, begin, calls, problems, at } = await phone(t);
  await begin();
  const step = await next(await ring(at, { CallSid: "CAlive" })), pass = step.split("/").at(-1)!;
  const bad: [string, string][] = [["/api/phone/phone-key-1/1", "CAlive"], [step, "CAlive2"], [step, ""], [step.replace("/1/", "/2/"), "CAlive"], [step.replace("key-1", "key-2"), "CAlive"], [`${step.slice(0, -1)}!`, "CAlive"], [`${step}A`, "CAlive"]];
  for (const [path, CallSid] of bad) assert.notEqual((await ring(path, { CallSid })).status, 200, path);
  assert.equal(calls.length, 1);
  assert.ok(problems.length >= 6);
  assert.ok(!problems.map(String).join().includes(pass) && !/phone-key|CAlive|234/.test(problems.map(String).join()));
});

test("false calls to one demo stop reaching Twilio, and do not touch another demo", async (t) => {
  const { ring, begin, asked, at } = await phone(t);
  await begin();
  await Promise.all(Array.from({ length: 20 }, () => ring(at, { CallSid: "CAmadeup" })));
  assert.equal(asked.length, 5);
  assert.equal((await ring(at, { CallSid: "CAlive" })).status, 403);
  for (let i = 0; i < 8; i++) assert.equal((await ring("/api/phone/phone-key-2/0", { CallSid: "CAlive" })).status, 200);
  assert.equal((await ring("/api/phone/phone-key-9/0", { CallSid: "CAmadeup" })).status, 200);
  assert.equal(asked.length, 13);
});

test("without a phone account there is no phone address", async (t) => {
  const { url, begin, calls } = await serve(t);
  await begin();
  assert.equal((await fetch(`${url}/api/phone/phone-key-1/0`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "CallSid=CAlive" })).status, 404);
  assert.equal(calls.length, 0);
});

test("a caller hears a safe sentence when our side fails or the demo has ended", async (t) => {
  const { ring, gone, begin, calls, problems, at } = await phone(t);
  const words = await (await ring(at, { CallSid: "CAboom" })).text();
  assert.match(words, /Do not load, and do not unload/);
  assert.doesNotMatch(words, /secret/);
  assert.equal(problems.length, 1);
  assert.match(await (await ring(at, { CallSid: "CAlate" })).text(), /could not check this call\. Do not load, and do not unload/);
  assert.equal(calls.length, 1);
  assert.match(String(problems[1]), /step 0: Twilio could not be asked in time/);
  gone.yes = true;
  await begin();
  assert.match(await (await ring(at, { CallSid: "CAlive" })).text(), /demo has ended/);
  // Also in the middle of a call, such as after our server has restarted.
  assert.match(await (await ring("/api/phone/phone-key-9/3/old-pass", { CallSid: "CAlive" })).text(), /demo has ended/);
});

test("any website can make a payment request and ask about it", async (t) => {
  const { url, post, calls } = await serve(t);
  const made = await post("/v1/payments", { amount: 45_000, for: "Shoes" }, { origin: "https://shop.example" });
  assert.equal(made.status, 201);
  assert.equal(made.headers.get("access-control-allow-origin"), "*");
  assert.equal(((await made.json()) as { pay_url: string }).pay_url, `${url}/pay/${LINK}`);
  assert.deepEqual(calls[0], ["create", { amount: 45_000, for: "Shoes" }, "127.0.0.1"]);
  const asked = await fetch(`${url}/v1/payments/${LINK}`);
  assert.deepEqual([asked.status, asked.headers.get("access-control-allow-origin"), asked.headers.get("cache-control")], [200, "*", "no-store"]);
  assert.equal((await fetch(`${url}/v1/payments`, { method: "OPTIONS" })).status, 204);
  assert.equal((await post("/v1/payments", { amount: 0 })).status, 400);
  assert.equal((await fetch(`${url}/v1/payments/0123456789abcdef`)).status, 404);
  for (const path of ["/v1/payments/short", "/v1/payments/", "/v1/other", "/v1/payments"]) assert.equal((await fetch(url + path)).status, 404, path);
  // Our other routes stay closed to other websites.
  assert.equal((await fetch(`${url}/api/health`)).headers.get("access-control-allow-origin"), null);
});

test("the link in an answer cannot be pointed at another place", async (t) => {
  const { url } = await serve(t), { port } = new URL(url);
  const link = (headers: Record<string, string>) => new Promise<string>((done, fail) => {
    request({ host: "127.0.0.1", port, path: `/v1/payments/${LINK}`, headers }, (res) => { let text = ""; res.on("data", (d) => { text += d; }).on("end", () => done((JSON.parse(text) as { pay_url: string }).pay_url)); }).on("error", fail).end();
  });
  assert.equal(await link({ host: "entrambi.example", "x-forwarded-proto": "https" }), `https://entrambi.example/pay/${LINK}`);
  assert.equal(await link({ host: "evil.example/x?" }), `/pay/${LINK}`);
});

test("the buyer's steps need a payment link, a known step and a limited size", async (t) => {
  const { url, post, calls } = await serve(t), path = `/api/pay/${LINK}`, wallet = "G".repeat(56);
  assert.equal((await post("/api/pay/short", { do: "steal" })).status, 404);
  for (const bad of [{ do: "take" }, {}, { do: "ask", step: "refund", wallet }, { do: "approve", wallet }]) assert.equal((await post(path, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await post(path, { do: "approve", step: "lock", wallet, entry: "x".repeat(30_000) })).status, 413);
  assert.deepEqual(calls, []);
  for (const good of [{ do: "wallet", wallet }, { do: "wallet", wallet, empty: true }, { do: "wallet-ready", wallet, tx: "t" }, { do: "pay-abroad", wallet }, { do: "arrive", wallet, chain: "arc", hash: "0x1" }, { do: "ask", step: "lock", wallet: `${wallet}more` }, { do: "approve", step: "release", wallet, entry: "e" }, { do: "refund" }]) assert.equal((await post(path, good)).status, 200);
  assert.equal((await post(path, { do: "steal" })).status, 202);
  const me = "127.0.0.1";
  assert.deepEqual(calls, [["wallet", LINK, wallet, me, false], ["wallet", LINK, wallet, me, true], ["ready", LINK, wallet, "t"], ["abroad", LINK, wallet, me], ["arrive", LINK, wallet, "arc", "0x1"], ["ask", LINK, "lock", wallet, me], ["approve", LINK, "release", wallet, "e", me], ["refund", LINK, me], ["steal", LINK, me]]);
  for (const page of ["/shop", "/new", `/pay/${LINK}`]) assert.equal((await fetch(url + page)).status, 200, page);
  assert.equal((await fetch(`${url}/pay/short`)).status, 404);
});

test("a quiet connection stays open, so a web front can use it again", { timeout: 15000 }, async (t) => {
  const { url } = await serve(t), socket = connect(Number(new URL(url).port), "127.0.0.1");
  t.after(() => socket.destroy());
  let got = "", closed = false;
  socket.on("data", (d) => { got += d; }).on("close", () => { closed = true; });
  const ask = () => socket.write("HEAD / HTTP/1.1\r\nHost: x\r\n\r\n");
  ask();
  await new Promise((r) => setTimeout(r, 7500));
  assert.equal(closed, false);
  ask();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(got.match(/HTTP\/1\.1 200/g)?.length, 2);
});
