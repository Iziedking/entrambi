// Twilio's side of a real phone call: is this call really happening, and the
// call engine's replies as Twilio's XML.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Input, Reply } from "@entrambi/core";

/** A Twilio trial ends a call after ten steps, and wants each answer within five seconds. */
export const PHONE_STEPS = 10;
/**
 * Neither of Twilio's speech engines lists Nigerian English, so we ask for British
 * English, which both have. A second try leaves the choice of engine to Twilio.
 * https://www.twilio.com/docs/voice/twiml/gather#speechmodel
 */
const LANGUAGE = "en-GB", ENGINE = { first: "deepgram_nova-3", again: "phone_call" };
/** For the steps that ask for keys, which can be said too. */
const KEY_HINTS = "yes, no, check, trader, again, zero, one, two, three, four, five, six, seven, eight, nine";
const HINTS = "naira, thousand, bags, baskets, crates, maize, tomatoes, onions, yams, rice, beans, cassava, pepper, each, deliver, Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday, December, January";

/**
 * The person on the phone. `rang` means that our side rang them, so the number is
 * really theirs. A number that calls in can be faked.
 */
export interface LiveCall { person: string; rang: boolean }
/** Why a call is not accepted. On our side means that we could not find out, so the caller hears a sentence. */
export interface NotLive { why: string; ourSide?: true }
export type LookUp = (call: string) => Promise<LiveCall | NotLive>;
export interface PhoneLine { origin: string; lookUp: LookUp }

const OVER = new Set(["completed", "busy", "failed", "no-answer", "canceled"]), CALL = /^CA[0-9a-f]{32}$/;
/** Twilio gives us five seconds for a whole answer, so finding out may take three. */
const LOOK_UP = { ms: 3000, tries: 3, again: 400 };

/**
 * Twilio does not sign a free trial's requests, so we do not trust the request:
 * we ask Twilio itself whether this call is live in our own account.
 */
export function twilioCalls(o: { account: string; key: string; secret: string }, get: typeof fetch = fetch, limit = LOOK_UP): LookUp {
  const authorization = `Basic ${Buffer.from(`${o.key}:${o.secret}`).toString("base64")}`;
  return async (call) => {
    if (!CALL.test(call)) return { why: "not a call number" };
    const signal = AbortSignal.timeout(limit.ms), url = `https://api.twilio.com/2010-04-01/Accounts/${o.account}/Calls/${call}.json`;
    try {
      for (let tries = 1; ; tries++) {
        const res = await get(url, { headers: { authorization }, redirect: "error", signal });
        if (res.status === 404) { // a call that has just begun may not be listed yet
          if (tries === limit.tries) return { why: "Twilio does not know this call" };
          await new Promise((r) => setTimeout(r, limit.again));
          continue;
        }
        if (!res.ok) return { why: `Twilio answered ${res.status}`, ourSide: true };
        const c = (await res.json()) as Record<string, unknown>;
        if (c.sid !== call || c.account_sid !== o.account) return { why: "another account's call" };
        if (typeof c.status !== "string" || OVER.has(c.status)) return { why: "this call is over" };
        const rang = String(c.direction).startsWith("outbound");
        return { person: String(rang ? c.to : c.from), rang };
      }
    } catch {
      return { why: "Twilio could not be asked in time", ourSide: true };
    }
  };
}

/** One pass for each step of each call. Only Twilio receives it, inside our answer to that call. */
export class Passes {
  readonly #key = randomBytes(32);
  make = (demo: string, call: string, step: number) => createHmac("sha256", this.#key).update(`${demo}|${call}|${step}`).digest("base64url");
  right(pass: string | undefined, demo: string, call: string, step: number): boolean {
    const given = Buffer.from(pass ?? ""), good = Buffer.from(this.make(demo, call, step));
    return given.length === good.length && timingSafeEqual(given, good);
  }
}

/** The phone is on only if all of its settings are there. */
export function phoneLine(env: Record<string, string | undefined>): { line?: PhoneLine; why: string } {
  const { TWILIO_ACCOUNT_SID: account = "", TWILIO_API_KEY: key = "", TWILIO_API_SECRET: secret = "", PUBLIC_ORIGIN: origin = "" } = env;
  if (!account && !key && !secret) return { why: "off" };
  if (!origin.startsWith("https://")) return { why: "off, because PUBLIC_ORIGIN is missing" };
  if (!/^AC[0-9a-f]{32}$/.test(account) || !/^SK[0-9a-f]{32}$/.test(key) || !secret) return { why: "off, because a Twilio setting is missing or wrong" };
  return { line: { origin, lookUp: twilioCalls({ account, key, secret }) }, why: "on" };
}

/** What the caller said or typed. */
export function heard(form: URLSearchParams): { call: string; input: Input } {
  const input: Input = {}, speech = form.get("SpeechResult"), keys = form.get("Digits");
  if (speech) input.speech = speech.slice(0, 600);
  if (keys) input.keys = keys.slice(0, 12);
  return { call: (form.get("CallSid") ?? "").slice(0, 40), input };
}

const safe = (text: string) => text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const xml = (inside: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inside}</Response>`;
const say = (words: string) => `<Say voice="Polly.Amy" language="en-GB">${safe(words)}</Say>`;

export const lastWords = (words: string) => xml(`${say(words)}<Hangup/>`);

/** `next` is where Twilio sends the caller's answer. */
export function toTwiml(reply: Reply, next: string): string {
  if (reply.expect === "end") return lastWords(reply.say);
  if (reply.expect === "wait") return xml(`${say(reply.say)}<Pause length="4"/><Redirect method="POST">${safe(next)}</Redirect>`);
  // A key press can be lost on the way from another country. Twilio's advice is to take speech as well.
  const input = reply.expect === "speech" ? "speech" : "dtmf speech";
  // It speaks first and listens after. Listening while it speaks lets a loudspeaker or any noise answer the question.
  const speech = ` language="${LANGUAGE}" speechModel="${reply.again ? ENGINE.again : ENGINE.first}" speechTimeout="${reply.keys === 1 ? 1 : reply.expect === "keys" ? 2 : 3}" hints="${reply.expect === "keys" ? KEY_HINTS : HINTS}"`;
  return xml(`${say(reply.say)}<Gather input="${input}" action="${safe(next)}" method="POST" timeout="8" actionOnEmptyResult="true"${reply.keys ? ` numDigits="${reply.keys}"` : ""}${speech}/><Redirect method="POST">${safe(next)}</Redirect>`); // if listening fails, ask again instead of hanging up
}
