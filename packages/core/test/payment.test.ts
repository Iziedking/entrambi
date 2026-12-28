import assert from "node:assert/strict";
import test from "node:test";
import { MARGIN_SECONDS, paymentAnswer } from "../src/status.ts";

const DEADLINE = 1_800_000_000, FAR = DEADLINE - MARGIN_SECONDS, at = (state: number, now = FAR) => paymentAnswer({ state, refund_after: BigInt(DEADLINE) }, now);
const flags = ({ status, send, handOver }: ReturnType<typeof at>) => [status, send, handOver];

test("a lock lets the goods travel, and only a payment lets them change hands", () => {
  assert.deepEqual([0, 1, 2, 3, 9].map((s) => flags(at(s))), [["waiting", false, false], ["locked", true, false], ["paid", true, true], ["returned", false, false], ["unknown", false, false]]);
});

test("a lock that may go back soon is not enough to send the goods", () => {
  assert.deepEqual(flags(at(1, FAR + 1)), ["locked", false, false]);
  assert.match(at(1, FAR + 1).say, /too close/);
  assert.deepEqual(flags(at(1, DEADLINE)), ["locked", false, false]);
  assert.match(at(1, DEADLINE).say, /deadline has passed/);
  assert.deepEqual(flags(at(2, DEADLINE + 1)), ["paid", true, true]);
});

test("no answer from Stellar is never a yes, and every no says not to send", () => {
  for (const a of [paymentAnswer(null, FAR), at(1, NaN)]) assert.deepEqual(flags(a), ["unknown", false, false]);
  for (const a of [paymentAnswer(null, FAR), at(0), at(1, FAR + 1), at(1, DEADLINE), at(3)]) assert.match(a.say, /Do not send the goods\.$/);
  assert.match(at(1).say, /Do not hand them over until this says paid/);
});
