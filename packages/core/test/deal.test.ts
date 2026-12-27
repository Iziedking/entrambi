import assert from "node:assert/strict";
import test from "node:test";
import { amountOf, differences, FIELDS, termsHash, total, type Terms } from "../src/deal.ts";
import { MARGIN_SECONDS, refundAfter, statusAnswer, UNKNOWN } from "../src/status.ts";
import { MAX_DAYS_AHEAD } from "../src/words.ts";

const contractId = "CDVUWEBKIULQLNODOPOGWN3FWII6BXBA6M2I4LKEEZS4SSRB3BFSGIDO";
const passphrase = "Test SDF Network ; September 2015";
const salt = new Uint8Array(32).fill(3);
const terms: Terms = { item: "maize", quantity: 10, unit: "bag", unitPrice: 50000, deliverBy: "2026-12-30" };
const h = (over: Partial<Terms> = {}, more = {}) => Buffer.from(termsHash({ passphrase, contractId, terms: { ...terms, ...over }, salt, ...more })).toString("hex");

test("each field that differs is named", () => {
  const other: Terms = { item: "beans", quantity: 11, unit: "basket", unitPrice: 50, deliverBy: "2026-12-31" };
  assert.deepEqual(differences(terms, terms), []);
  for (const f of FIELDS) assert.deepEqual(differences(terms, { ...terms, [f]: other[f] }), [f]);
  assert.deepEqual(differences(terms, other), [...FIELDS]);
});
test("versions that match always make the same fingerprint, and others never do", () => {
  for (const [a, b] of [["tomato", "Tomatoes"], ["bean", "beans"], ["palm oil", " Palm  Oil "], ["berry", "berries"], ["cassava", "cassava"]] as const) {
    assert.deepEqual(differences({ ...terms, item: a }, { ...terms, item: b }), [], a);
    assert.equal(h({ item: a }), h({ item: b }), a);
  }
  assert.equal(h({ unit: "bunch" }), h({ unit: "bunches" }));
  const others = [
    h({ item: "beans" }), h({ quantity: 11 }), h({ unit: "basket" }), h({ unitPrice: 45000 }), h({ deliverBy: "2026-12-31" }),
    h({ quantity: 20, unitPrice: 25000 }), h({}, { salt: new Uint8Array(32) }), h({}, { passphrase: "other" }),
  ];
  assert.equal(new Set([h(), ...others]).size, others.length + 1);
});
test("code works out the total and refuses bad numbers", () => {
  assert.equal(total(terms), 500000);
  assert.equal(amountOf(terms), 5_000_000_000_000n);
  for (const bad of [{ quantity: 0 }, { quantity: 1.5 }, { unitPrice: -1 }, { quantity: 2 ** 40, unitPrice: 2 ** 40 }]) {
    assert.throws(() => total({ ...terms, ...bad }));
  }
});
test("the latest delivery day still fits the contract's 30 days", () => {
  const start = Date.parse("2026-12-24T00:00:00+01:00") / 1000;
  const last = new Date(Date.parse("2026-12-24T12:00:00Z") + MAX_DAYS_AHEAD * 864e5).toISOString().slice(0, 10);
  assert.ok(refundAfter(last) - start <= 30 * 86400);
});

test("only a locked deal with enough time says load", () => {
  const deadline = refundAfter("2026-12-30");
  assert.equal(new Date(deadline * 1000).toISOString(), "2027-01-01T23:00:00.000Z");
  const at = (state: number, now: number) => statusAnswer({ state, refund_after: BigInt(deadline) }, now);
  assert.equal(at(1, deadline - MARGIN_SECONDS).load, true);
  assert.match(at(1, deadline - MARGIN_SECONDS).say, /after Friday 1 January\./);
  assert.match(statusAnswer({ state: 1, refund_after: 1798067700n }, 1798067000).say, /from Thursday 24 December at 12:15 am\. That is too close/);
  for (const now of [deadline - MARGIN_SECONDS + 1, deadline - 1, deadline, deadline + 999]) {
    assert.equal(at(1, now).load, false);
    assert.match(at(1, now).say, /^Do not load/);
  }
  assert.match(at(1, deadline).say, /The deadline has passed/);
  for (const state of [0, 2, 3, 4]) assert.equal(at(state, deadline - 10 * MARGIN_SECONDS).load, false);
  for (const state of [0, 1, 3, 4]) assert.doesNotMatch(at(state, 0).say, /^Paid/);
  assert.match(at(2, 0).say, /^Paid\. You can unload\. .*simulated/);
});

test("every answer except paid also warns against unloading", () => {
  const deadline = refundAfter("2026-12-30");
  const at = (state: number, now: number) => statusAnswer({ state, refund_after: BigInt(deadline) }, now);
  const early = deadline - 10 * MARGIN_SECONDS;
  for (const a of [UNKNOWN, at(0, early), at(1, early), at(1, deadline - 60), at(1, deadline + 60), at(9, early)]) {
    assert.equal(a.unload, false);
    assert.match(a.say, /do not unload/i);
  }
  assert.match(at(3, early).say, /Do not deliver/);
  assert.doesNotMatch(at(2, early).say, /do not/i);
});
