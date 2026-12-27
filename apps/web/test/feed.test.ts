import assert from "node:assert/strict";
import test from "node:test";
import { isTooOld } from "@entrambi/core/stellar";
import { Feed, type Fetch } from "../server/feed.ts";

// What the public test server answered on 24 December 2026.
const TOO_OLD = { code: -32600, message: "startLedger must be within the ledger range: 6289746 - 6410705" };

test("each reader gets every event once, starting from now", async () => {
  const pages = [["a"], [], ["b", "c"]], asked: (string | undefined)[] = [];
  const feed = new Feed<string>(async () => async (cursor) => { asked.push(cursor); return { events: pages.shift() ?? [], cursor: `c${asked.length}` }; }, isTooOld);
  await feed.pull();
  const late = feed.reader();
  await feed.pull();
  await feed.pull();
  const first = await late(undefined);
  assert.deepEqual(first.events, ["b", "c"]);
  assert.deepEqual((await late(first.cursor)).events, []);
  assert.deepEqual(asked, [undefined, "c1", "c2"]);
});

test("after a quiet week the feed starts again from now, and readers keep working", async () => {
  let opened = 0, forgotten = false;
  const feed = new Feed<string>(async (): Promise<Fetch<string>> => {
    const n = ++opened;
    return async (cursor) => {
      if (forgotten && n === 1) throw TOO_OLD;
      return { events: cursor === undefined ? [`first of ${n}`] : [], cursor: "c" };
    };
  }, isTooOld);
  await feed.pull();
  const reader = feed.reader();
  forgotten = true;
  await feed.pull();
  assert.equal(opened, 2);
  assert.deepEqual((await reader(undefined)).events, ["first of 2"]);
  await feed.pull();
  assert.equal(opened, 2);
});

test("other problems keep our place", async () => {
  const asked: (string | undefined)[] = [];
  let down = false, opened = 0;
  const feed = new Feed<string>(async () => { opened += 1; return async (cursor) => { asked.push(cursor); if (down) throw new Error("no network"); return { events: [], cursor: "c1" }; }; }, isTooOld);
  await feed.pull();
  down = true;
  await assert.rejects(feed.pull(), /no network/);
  down = false;
  await feed.pull();
  assert.deepEqual([asked, opened], [[undefined, "c1", "c1"], 1]);
});

test("old events are let go without readers losing their place", async () => {
  let n = 0;
  const feed = new Feed<number>(async () => async () => ({ events: Array.from({ length: 700 }, () => ++n), cursor: "c" }), isTooOld);
  const reader = feed.reader();
  await feed.pull();
  const one = await reader(undefined);
  await feed.pull();
  assert.deepEqual([one.events.length, (await reader(one.cursor)).events[0]], [700, 701]);
});
