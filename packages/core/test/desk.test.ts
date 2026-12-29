import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SimulatedBank } from "../src/bank.ts";
import type { Terms } from "../src/deal.ts";
import { Ringer, type ReleaseEvent } from "../src/ring.ts";
import { Store } from "../src/store.ts";
import { NOW, setUp } from "./fake.ts";

const terms: Terms = { item: "maize", quantity: 10, unit: "bag", unitPrice: 50000, deliverBy: "2026-12-30" };
const CANNOT = "I cannot check right now. Do not load, and do not unload.";
const LOCKED = 1, RELEASED = 2;

test("status is read from Stellar, and any problem means do not load", async () => {
  const { chain, desk, status, store } = setUp();
  await desk.openDeal(terms, "0000000101");
  assert.equal((await status(0)).say, "No money yet. Do not load, and do not unload.");
  chain.deals[0]!.state = LOCKED;
  assert.equal((await status(0)).load, true);
  chain.down = true;
  assert.equal((await status(0)).say, CANNOT);
  chain.down = false;
  chain.slow = new Promise(() => {}); // never answers
  assert.equal((await status(0)).say, CANNOT);
  chain.slow = null;
  assert.equal((await desk.status(store.state.deals[0]!, NOW / 1000 + 121)).say, CANNOT); // clocks too far apart
  assert.equal((await status(0)).load, true);
});

test("an answer older than the last one is refused, even after a restart", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "entrambi-")), "deals.json");
  const first = setUp(path);
  await first.desk.openDeal(terms, "0000000101");
  first.chain.deals[0]!.state = LOCKED;
  first.chain.ledger = 500;
  assert.equal((await first.status(0)).load, true);

  const again = setUp(path);
  again.chain.deals = first.chain.deals;
  assert.equal(again.store.state.deals[0]!.lastLedger, 500);
  again.chain.answersFrom = 499;
  assert.equal((await again.status(0)).say, CANNOT);
  again.chain.answersFrom = 500;
  assert.equal((await again.status(0)).load, true);
});

test("a damaged file stops the start and is not replaced", () => {
  const path = join(mkdtempSync(join(tmpdir(), "entrambi-")), "deals.json");
  writeFileSync(path, '{"deals":');
  assert.throws(() => new Store(path));
  assert.equal(readFileSync(path, "utf8"), '{"deals":');
});

const MINUTE = 60_000;
async function matched() {
  const s = setUp();
  const deal = await s.desk.openDeal(terms, "0000000101");
  s.store.update(deal, { traderTerms: terms });
  const name = (code: string, wallet: string, caller = "phone-1", now = NOW) => s.desk.nameTrader(deal, { code, wallet, caller }, now);
  return { ...s, deal, name, buyer: () => s.chain.deals[0]!.buyer };
}
const wrongFor = (code: string) => String(((Number(code) - 100_000 + 1) % 900_000) + 100_000);

test("the deal number alone names nobody", async () => {
  const { desk, deal, name, buyer } = await matched();
  await assert.rejects(name("", "GSTRANGER"));
  await assert.rejects(name("123456", "GSTRANGER"));
  const code = desk.issuePageCode(deal, NOW);
  assert.match(code, /^\d{6}$/);
  await assert.rejects(name(wrongFor(code), "GSTRANGER"));
  assert.equal(buyer(), null);
  await name(code, "GTRADER");
  assert.equal(buyer(), "GTRADER");
});

test("no code is given before both versions match", async () => {
  const { desk } = setUp();
  const deal = await desk.openDeal(terms, "0000000101");
  assert.throws(() => desk.issuePageCode(deal, NOW));
});

test("a page code works once, for 30 minutes", async () => {
  const { desk, deal, name, buyer } = await matched();
  const used = desk.issuePageCode(deal, NOW), old = desk.issuePageCode(deal, NOW);
  await name(used, "GTRADER");
  await assert.rejects(name(used, "GSTRANGER"));
  await assert.rejects(name(old, "GSTRANGER", "phone-1", NOW + 31 * MINUTE));
  assert.equal(buyer(), "GTRADER");
});

test("one code cannot name two wallets at once, and a failure on Stellar does not waste it", async () => {
  const { chain, desk, deal, name, buyer } = await matched();
  const code = desk.issuePageCode(deal, NOW);
  const both = await Promise.allSettled([name(code, "GTRADER"), name(code, "GSTRANGER")]);
  assert.deepEqual(both.map((r) => r.status), ["fulfilled", "rejected"]);
  assert.equal(buyer(), "GTRADER");
  const next = desk.issuePageCode(deal, NOW);
  chain.down = true;
  await assert.rejects(name(next, "GOTHER"));
  chain.down = false;
  await name(next, "GOTHER");
  assert.equal(buyer(), "GOTHER");
});

test("guessing codes is limited for each caller and does not block the trader", async () => {
  const { desk, deal, name, buyer } = await matched();
  const code = desk.issuePageCode(deal, NOW);
  for (let i = 0; i < 10; i++) await assert.rejects(name(wrongFor(code), "GSTRANGER", "guesser"));
  await assert.rejects(name(code, "GSTRANGER", "guesser")); // even the right code, from this caller
  assert.equal(buyer(), null);
  await name(code, "GTRADER", "trader");
  assert.equal(buyer(), "GTRADER");
});

test("many callers together cannot keep guessing one code", async () => {
  const { desk, deal, name } = await matched();
  const code = desk.issuePageCode(deal, NOW);
  for (let i = 0; i < 20; i++) await assert.rejects(name(wrongFor(code), "GSTRANGER", `guesser-${i}`));
  await assert.rejects(name(code, "GSTRANGER", "last"));
  const fresh = desk.issuePageCode(deal, NOW); // the trader calls again
  await name(fresh, "GTRADER", "trader");
});

test("the saved file never holds a page code", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "entrambi-")), "deals.json");
  const { desk, store } = setUp(path);
  const deal = await desk.openDeal(terms, "0000000101");
  store.update(deal, { traderTerms: terms });
  assert.ok(!readFileSync(path, "utf8").includes(`"${desk.issuePageCode(deal, NOW)}"`));
});

test("the practice bank takes practice accounts only and credits each payment once", () => {
  const bank = new SimulatedBank();
  for (const real of ["0123456789", "3012345678", "000000010", "00000001011", "", "abcdefghij"]) {
    assert.equal(bank.lookup(real), null, real);
    assert.throws(() => bank.reserve(real));
  }
  const a = bank.reserve("0000000101"), b = bank.reserve("0000000101");
  assert.notEqual(a, b);
  assert.equal(bank.credit("event-1", a, 500n), true);
  assert.equal(bank.credit("event-1", a, 500n), false);
  assert.equal(bank.credit("event-2", 99n, 500n), false);
  assert.equal(bank.balance("0000000101"), 500n);
});

async function ringing() {
  const s = setUp();
  await s.desk.openDeal(terms, "0000000101");
  s.chain.now = Date.now() / 1000;
  const rings: string[] = [];
  let page: { events: ReleaseEvent[]; cursor: string } = { events: [], cursor: "c0" };
  const ringer = new Ringer(s.desk, async () => page, (deal, say) => { rings.push(`${deal.number}: ${say}`); });
  const report = (ids: string[], cursor: string, dealId = "1") => {
    page = { events: ids.map((eventId) => ({ eventId, dealId, ledger: s.chain.ledger })), cursor };
    return ringer.poll();
  };
  return { ...s, rings, report };
}

test("a release rings once, however often it is reported", async () => {
  const { chain, rings, report, store } = await ringing();
  chain.deals[0]!.state = RELEASED;
  await report(["e1", "e1"], "c1");
  await report(["e1"], "c1");
  await report(["e2"], "c2"); // the same release under another event ID
  assert.equal(rings.length, 1);
  assert.match(rings[0]!, /Paid\. You can unload/);
  assert.equal(store.state.cursor, "c2");
});

test("a false or unknown release never says paid", async () => {
  const { chain, rings, report } = await ringing();
  chain.deals[0]!.state = LOCKED;
  await report(["e1"], "c1");
  await report(["e2"], "c2", "77");
  assert.deepEqual(rings, []);
});

test("a release that cannot be confirmed yet rings later", async () => {
  const { chain, rings, report, store } = await ringing();
  chain.deals[0]!.state = RELEASED;
  chain.down = true;
  await report(["e1"], "c1");
  assert.deepEqual(rings, []);
  assert.equal(store.state.cursor, undefined);
  chain.down = false;
  chain.answersFrom = chain.ledger - 1; // still an old answer
  await report(["e1"], "c1");
  assert.deepEqual(rings, []);
  chain.answersFrom = null;
  await report(["e1"], "c1");
  assert.equal(rings.length, 1);
});

test("a deal keeps its money and its seller, also after a restart", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "entrambi-money-")), "deals.json"), { desk, chain } = setUp(path), payout = "GSELLER";
  await desk.openDeal(terms, "0000000101", undefined, { currency: "USDC", payout });
  assert.equal(chain.deals[0]!.payout, payout);
  const [kept] = new Store(path).state.deals;
  assert.deepEqual([kept!.currency, kept!.payout], ["USDC", payout]);
});
