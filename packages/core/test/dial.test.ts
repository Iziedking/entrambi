import assert from "node:assert/strict";
import test from "node:test";
import type { Reply } from "../src/call.ts";
import type { Terms } from "../src/deal.ts";
import { DialLine, SCREEN } from "../src/dial.ts";
import { checkTerms } from "../src/words.ts";
import { NOW, setUp } from "./fake.ts";

function phone(o: { replyMs?: number } = {}) {
  const s = setUp(), errors: unknown[] = [], seen: Reply[] = [], announced: string[] = [];
  let now = NOW, n = 0;
  const line = new DialLine({ desk: s.desk, replyMs: 40, clock: () => now, onError: (e) => errors.push(e), onDeal: (d) => announced.push(d.number), ...o });
  const dial = async (caller?: string) => {
    const id = `dial-${++n}`;
    let last = await line.handle(id, 0, {}, caller);
    seen.push(last);
    const type = async (...all: string[]) => { for (const keys of all) { last = await line.handle(id, last.step, { keys }, caller); seen.push(last); } return last; };
    return { id, type, last: () => last };
  };
  const sell = async () => { const c = await dial(); await c.type("1", "1", "1", "10", "50000", "5", "101", "1"); return s.store.state.deals.at(-1)!; };
  return { ...s, line, dial, sell, errors, seen, announced, later: (ms: number) => { now += ms; } };
}
const DEAL: Terms = { item: "maize", quantity: 10, unit: "bag", unitPrice: 50000, deliverBy: "2026-12-29" };

test("a farmer sells with number keys only", async () => {
  const { dial, store, chain, seen, announced } = phone(), c = await dial();
  assert.match(c.last().say, /1 Sell my harvest\n2 Is my money locked\?/);
  await c.type("1", "1", "1", "10", "50000", "5", "101");
  assert.match(c.last().say, /10 bags of maize, 50,000 naira for one bag\. Total 500,000 naira\. Deliver by Tuesday 29 December/);
  assert.equal(chain.opened, 0); // hang up here and nothing exists
  assert.match((await c.type("9")).say, /1 Yes\n2 Start again/);
  assert.equal(chain.opened, 0); // only 1 means yes
  await c.type("1");
  const deal = store.state.deals[0]!;
  assert.deepEqual(deal.terms, DEAL);
  assert.equal(c.last().expect, "end");
  assert.ok(c.last().say.includes(`${deal.number.slice(0, 3)} ${deal.number.slice(3)}`));
  assert.match(c.last().say, /Do not load/);
  assert.deepEqual(announced, [deal.number]);
  assert.ok(seen.every((r) => r.expect !== "speech" && r.expect !== "either"));
});

test("every screen fits one message, even with the longest answers", async () => {
  const { dial, seen, sell, chain, store, later } = phone(), c = await dial();
  await c.type("9", "1", "9", "7", "?", "dried hibiscus flowr", "x", "3", "0", "99999", "abc", "9999999", "9", "4", "12", "909");
  assert.equal(c.last().expect, "keys", c.last().say);
  assert.match(c.last().say, /1 Yes\n2 Start again/);
  await c.type("5", "1");
  await sell();
  const { number } = store.state.deals.at(-1)!, ask = async () => (await (await dial()).type("2", number)).say, on = chain.deals.at(-1)!;
  await ask();
  for (const state of [1, 2, 3]) { on.state = state; await ask(); }
  on.state = 1;
  chain.now = Number(on.refund_after) - 3600; later(chain.now * 1000 - NOW);
  assert.match(await ask(), /too close/);
  chain.now += 7200; later(7200_000);
  assert.match(await ask(), /deadline has passed/);
  assert.match(await (await dial()).type("2", "000000").then((r) => r.say), /do not know that code/);
  for (const r of seen) assert.ok(r.say.length <= SCREEN && !/[^\x20-\x7e\n]/.test(r.say), `${r.say.length}: ${r.say}`);
});

test("wrong input asks again, and the third time ends with a warning", async () => {
  const { dial, chain } = phone(), c = await dial();
  await c.type("1", "1", "1");
  assert.match((await c.type("ten")).say, /whole number\.\nHow many bags\?/);
  assert.match((await c.type("0")).say, /How many bags\?/);
  assert.match((await c.type("-4")).say, /Do not load, and do not unload/);
  assert.equal(c.last().expect, "end");
  assert.equal(chain.opened, 0);
  const d = await dial();
  await d.type("1", "1", "1", "x", "x", "10", "x", "x", "50,000");
  assert.match(d.last().say, /which day/); // a good answer clears the count
});

test("other produce needs a short name", async () => {
  const { dial } = phone(), c = await dial();
  assert.match((await c.type("1", "7", "unpolished brown rice")).say, /Use a short name/);
  assert.match((await c.type("ginger", "1")).say, /How many bags/);
});

test("start again asks for everything again", async () => {
  const { dial, store } = phone(), c = await dial();
  await c.type("1", "1", "1", "10", "50000", "5", "101", "2");
  assert.match(c.last().say, /What are you selling/);
  await c.type("2", "2", "3", "7000", "1", "102", "1");
  assert.deepEqual(store.state.deals.map((d) => d.terms), [{ item: "rice", quantity: 3, unit: "basket", unitPrice: 7000, deliverBy: "2026-12-25" }]);
});

test("a step sent twice makes one deal, and an ended session stays ended", async () => {
  const { line, dial, chain } = phone(), c = await dial();
  await c.type("1", "1", "1", "10", "50000", "5", "101");
  const { step } = c.last(), [a, b] = await Promise.all([line.handle(c.id, step, { keys: "1" }), line.handle(c.id, step, { keys: "1" })]);
  assert.equal(chain.opened, 1);
  assert.deepEqual(a, b);
  assert.deepEqual(await line.handle(c.id, a.step, { keys: "1" }), a);
  const d = await dial(), first = await line.handle(d.id, 1, { keys: "1" });
  assert.match(first.say, /What are you selling/);
  assert.deepEqual(await line.handle(d.id, 1, { keys: "1" }), first); // the second copy does not pick maize
  assert.match((await line.handle("never", 3, { keys: "1" })).say, /session has ended\. Do not load/);
});

test("a slow Stellar gives a waiting screen, then the number; a broken one gives no number", async () => {
  const { dial, chain, errors } = phone(), c = await dial();
  let go = () => {};
  chain.slow = new Promise((r) => { go = r; });
  assert.equal((await c.type("1", "1", "1", "10", "50000", "5", "101", "1")).expect, "wait");
  assert.equal((await c.type("")).expect, "wait");
  go();
  assert.match((await c.type("")).say, /Your deal number is/);
  assert.equal(chain.opened, 1);
  chain.slow = null; chain.down = true;
  const d = await dial();
  assert.match((await d.type("1", "1", "1", "10", "50000", "5", "101", "1")).say, /could not record your deal\. Do not load/);
  assert.equal(errors.length, 1);
});

test("only Stellar can make the dial code say that a farmer may load", async () => {
  const { dial, sell, chain } = phone(), { number } = await sell(), ask = async () => (await (await dial()).type("2", number)).say;
  assert.match(await ask(), /No money yet/);
  chain.deals[0]!.state = 1;
  assert.match(await ask(), /You can load/);
  chain.down = true;
  assert.match(await ask(), /cannot check right now\. Do not load/);
});

test("guessing deal numbers is stopped for that phone only", async () => {
  const { dial, sell, chain } = phone(), { number } = await sell();
  chain.deals[0]!.state = 1;
  for (let i = 0; i < 5; i++) await (await dial("guesser")).type("2", "000000", "000001");
  assert.match((await (await dial("guesser")).type("2", number)).say, /Too many tries/);
  assert.match((await (await dial("farmer")).type("2", number)).say, /You can load/);
});

test("the app and the call share one rule for comparing", async () => {
  const { desk, sell, chain } = phone(), deal = await sell();
  const told: string[][] = [], mine = (over: Partial<Terms>, caller = "a") => desk.compare(deal, { ...DEAL, ...over }, caller, NOW, (w) => told.push(w));
  assert.deepEqual(await mine({ unitPrice: 45000 }), { is: "different", wrong: ["unitPrice"] });
  assert.deepEqual(await mine({ unitPrice: 1, quantity: 1, item: "rice" }), { is: "unknown" });
  assert.equal(deal.traderTerms, undefined);
  const same = await mine({});
  assert.ok(same.is === "same" && /^\d{6}$/.test(same.code));
  assert.deepEqual(await mine({ unitPrice: 45000 }), { is: "unknown" }); // a stranger learns nothing after a match
  assert.deepEqual(told, [["unitPrice"], ["item", "quantity", "unitPrice"], [], ["unitPrice"]]);
  for (let i = 0; i < 10; i++) await mine({ quantity: 1 }, "b");
  assert.deepEqual(await mine({}, "b"), { is: "blocked" });
  chain.deals[0]!.state = 1;
  assert.deepEqual(await mine({}), { is: "closed", state: "Locked" });
  chain.down = true;
  assert.deepEqual(await mine({}), { is: "closed", state: null });
});

test("typed terms must be whole, near and sensible", () => {
  const check = (over: object) => checkTerms({ ...DEAL, ...over }, "2026-12-24");
  assert.deepEqual(check({ item: " Maize " }), DEAL);
  assert.ok(check({ deliverBy: "2026-12-24" }));
  for (const bad of [{ item: "" }, { item: 5, unit: "" }, { quantity: 0 }, { quantity: 1.5 }, { quantity: "10" }, { unitPrice: -1 }, { quantity: 9e15, unitPrice: 9 }, { deliverBy: "2026-12-23" }, { deliverBy: "2027-03-01" }, { deliverBy: "soon" }, { deliverBy: "2026-13-40" }]) {
    assert.equal(check(bad), null, JSON.stringify(bad));
  }
});
