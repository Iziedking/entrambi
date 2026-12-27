import assert from "node:assert/strict";
import test from "node:test";
import { sample } from "@entrambi/testnet";
import { Answers, type Source } from "../server/ai.ts";

const example = sample(Date.parse("2026-12-24T09:00:00Z"));
const run = async (a: Answers, speech: string) => {
  const from: Source[] = [];
  const answer = await a.understand(speech, "2026-12-24", example, (s) => from.push(s)).catch(() => "failed");
  return [answer, from[0]];
};

test("the examples have saved answers, with this week's date", () => {
  assert.equal(example.deliverBy, "2026-12-29");
  assert.match(example.say("farmer"), /Tuesday the 29th of December/);
  assert.equal(JSON.parse(example.answer(example.say("trader-first"))!).unit_price, 45000);
  assert.equal(example.answer("ten bags of rice"), null);
});

test("without a key, only the examples work", async () => {
  const a = new Answers({ ask: null, perDay: 10 });
  assert.equal(a.live, false);
  assert.equal((await run(a, example.say("farmer")))[1], "saved");
  assert.deepEqual(await run(a, "ten bags of rice"), ["failed", undefined]);
});

test("a live answer is marked live, and a failure falls back to a saved one", async () => {
  let up = true;
  const a = new Answers({ ask: async () => { if (!up) throw new Error("down"); return "{}"; }, perDay: 10 });
  assert.deepEqual(await run(a, "anything"), ["{}", "live"]);
  up = false;
  assert.equal((await run(a, example.say("farmer")))[1], "saved");
  assert.deepEqual(await run(a, "anything"), ["failed", undefined]);
});

test("live answers stop at the daily limit and start again the next day", async () => {
  let now = Date.parse("2026-12-24T09:00:00Z"), asked = 0;
  const a = new Answers({ ask: async () => { asked += 1; return "{}"; }, perDay: 2, clock: () => now });
  for (let i = 0; i < 4; i++) await run(a, "anything");
  assert.equal(asked, 2);
  now += 86400_000;
  assert.equal(a.live, true);
  await a.understand(example.say("farmer"), "2026-12-24", example, () => {}, false); // this visitor has used their share
  assert.equal(asked, 2);
});
