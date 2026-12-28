import assert from "node:assert/strict";
import test from "node:test";
import { phoneLine, toTwiml, twilioCalls } from "../server/twilio.ts";

const account = `AC${"a".repeat(32)}`, key = `SK${"b".repeat(32)}`, call = `CA${"c".repeat(32)}`;
/** Twilio's answers, one for each time it is asked. The last one repeats. */
function twilio(answers: ([number, object?] | "down")[], slow = 0, limit = { ms: 3000, tries: 3, again: 1 }) {
  const asked: { url: string; auth: string | null }[] = [];
  const lookUp = twilioCalls({ account, key, secret: "s" }, async (url, init) => {
    asked.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
    const a = answers[Math.min(asked.length, answers.length) - 1]!;
    await new Promise<void>((yes, no) => {
      if (init!.signal!.aborted) no(init!.signal!.reason);
      init!.signal!.addEventListener("abort", () => no(init!.signal!.reason));
      setTimeout(yes, slow);
    });
    if (a === "down") throw new TypeError("fetch failed");
    return Response.json(a[1] ?? {}, { status: a[0] });
  }, limit);
  return { asked, lookUp };
}
const live = { sid: call, account_sid: account, status: "in-progress", direction: "outbound-api", to: "+2340000000", from: "+15550100" };

test("a live call of ours is accepted, with the person's number", async () => {
  const { asked, lookUp } = twilio([[200, live]]);
  assert.deepEqual(await lookUp(call), { person: "+2340000000", rang: true });
  assert.deepEqual(asked, [{ url: `https://api.twilio.com/2010-04-01/Accounts/${account}/Calls/${call}.json`, auth: `Basic ${Buffer.from(`${key}:s`).toString("base64")}` }]);
  assert.deepEqual(await twilio([[200, { ...live, direction: "inbound", status: "ringing" }]]).lookUp(call), { person: "+15550100", rang: false });
});

test("anything else is refused with a reason", async () => {
  const no = (why: string) => ({ why }), ours = (why: string) => ({ why, ourSide: true });
  for (const status of ["completed", "busy", "failed", "no-answer", "canceled", undefined]) assert.deepEqual(await twilio([[200, { ...live, status }]]).lookUp(call), no("this call is over"));
  assert.deepEqual(await twilio([[200, { ...live, account_sid: `AC${"d".repeat(32)}` }]]).lookUp(call), no("another account's call"));
  assert.deepEqual(await twilio([[200, { ...live, sid: `CA${"d".repeat(32)}` }]]).lookUp(call), no("another account's call"));
  assert.deepEqual(await twilio([[401]]).lookUp(call), ours("Twilio answered 401"));
  assert.deepEqual(await twilio(["down"]).lookUp(call), ours("Twilio could not be asked in time"));
});

test("a call that is not listed yet is asked about three times at most", async () => {
  const late = twilio([[404], [404], [200, live]]), never = twilio([[404]]);
  assert.deepEqual(await late.lookUp(call), { person: "+2340000000", rang: true });
  assert.deepEqual(await never.lookUp(call), { why: "Twilio does not know this call" });
  assert.deepEqual([late.asked.length, never.asked.length], [3, 3]);
});

test("one time limit covers every try with a slow Twilio", async () => {
  const time = async (t: ReturnType<typeof twilio>) => { const at = Date.now(), said = await t.lookUp(call); return { said, ms: Date.now() - at }; };
  const limit = { ms: 300, tries: 3, again: 10 }, late = { why: "Twilio could not be asked in time", ourSide: true };
  const stuck = await time(twilio([[200, live]], 5000, limit)), each = await time(twilio([[404]], 200, limit));
  assert.deepEqual([stuck.said, each.said], [late, late]);
  for (const { ms } of [stuck, each]) assert.ok(ms >= 250 && ms < 500, `${ms} ms`);
  assert.deepEqual((await time(twilio([[404], [200, live]], 100, limit))).said, { person: "+2340000000", rang: true });
});

test("only a real call number is put into Twilio's address", async () => {
  const { asked, lookUp } = twilio([[200, live]]);
  for (const bad of ["", "CA1", `${call}0`, `${call}/../x`, "../../Messages", call.toUpperCase()]) assert.deepEqual(await lookUp(bad), { why: "not a call number" });
  assert.equal(asked.length, 0);
});

test("each reply becomes the right Twilio step", () => {
  const next = "https://a.example/api/phone/k/2";
  const keys = toTwiml({ step: 2, say: `Say <it> & "go"`, expect: "keys", keys: 10 }, next);
  assert.match(keys, /<Response><Say [^>]+>Say &#60;it&#62; &#38; &#34;go&#34;<\/Say><Gather input="dtmf speech" action="https:\/\/a\.example\/api\/phone\/k\/2" method="POST" timeout="8" actionOnEmptyResult="true" numDigits="10" language="en-GB" speechModel="deepgram_nova-3" speechTimeout="2" hints="yes, no, [a-z, ]+"\/><Redirect method="POST">https:\/\/a\.example\/api\/phone\/k\/2<\/Redirect>/);
  assert.match(toTwiml({ step: 2, say: "a", expect: "either" }, next), /input="dtmf speech".*speechTimeout="3"/);
  assert.match(toTwiml({ step: 2, say: "a", expect: "either", again: true }, next), /language="en-GB" speechModel="phone_call"/); // a second try listens in another way
  assert.match(toTwiml({ step: 2, say: "a", expect: "keys", keys: 1 }, next), /input="dtmf speech".*numDigits="1".*speechTimeout="1"/);
  assert.match(toTwiml({ step: 2, say: "a", expect: "speech" }, next), /input="speech"/);
  assert.match(toTwiml({ step: 2, say: "a", expect: "wait" }, next), /<Pause length="4"\/><Redirect method="POST">https:\/\/a\.example\/api\/phone\/k\/2<\/Redirect>/);
  const end = toTwiml({ step: 2, say: "a", expect: "end" }, next);
  assert.match(end, /<Hangup\/>/);
  assert.doesNotMatch(end, /k\/2/);
});

test("the phone is on only with every setting", () => {
  const all = { PUBLIC_ORIGIN: "https://a.example", TWILIO_ACCOUNT_SID: account, TWILIO_API_KEY: key, TWILIO_API_SECRET: "hidden" };
  assert.equal(phoneLine(all).line!.origin, "https://a.example");
  for (const off of [{}, { PUBLIC_ORIGIN: "https://a.example" }, ...Object.keys(all).map((k) => ({ ...all, [k]: undefined })), { ...all, PUBLIC_ORIGIN: "http://a.example" }, { ...all, TWILIO_API_KEY: "SK1" }, { ...all, TWILIO_API_KEY: account }]) {
    const { line, why } = phoneLine(off);
    assert.equal(line, undefined, JSON.stringify(off));
    assert.match(why, /^off/);
    assert.doesNotMatch(why, /hidden|aaa|bbb/);
  }
});
