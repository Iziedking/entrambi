import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Address, Asset, Keypair, Operation, StrKey, xdr } from "@stellar/stellar-sdk";
import { NoAnswer, V } from "@entrambi/core/stellar";
import { FakeChain } from "../../../packages/core/test/fake.ts";
import { sample } from "@entrambi/testnet";
import { Answers } from "../server/ai.ts";
import { Feed } from "../server/feed.ts";
import type { Ground } from "../server/ground.ts";
import { Visit, WALLET_CODE, type Side } from "../server/visit.ts";

const HASH = "ab".repeat(32), WALLET = StrKey.encodeContract(new Uint8Array(32).fill(3)), TOKEN = StrKey.encodeContract(new Uint8Array(32).fill(2));
const STATES: Record<string, number> = { lock: 1, release: 2 };
const invocation = (contract: string, functionName: string, args: xdr.ScVal[], subInvocations: xdr.SorobanAuthorizedInvocation[] = []) => new xdr.SorobanAuthorizedInvocation({
  function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName, args })),
  subInvocations,
});

/** A visitor's demo on a stand-in for Stellar. */
async function opened(o: { phone?: boolean } = {}) {
  const chain = Object.assign(new FakeChain(), { payout: Keypair.random().publicKey(), payer: () => payer }), payer = Keypair.random();
  chain.now = Date.now() / 1000;
  /** What happens to a lock or a release: "works", or its answer is lost and it "landed", is "late" or is "gone". */
  const how = { it: "works" as "works" | "landed" | "late" | "gone" };
  const move = async (fn: string, buyer: string) => {
    if (how.it === "works" || how.it === "landed") Object.assign(chain.deals[0]!, { state: STATES[fn], buyer });
    chain.ledger += 1;
    if (how.it !== "works") throw new NoAnswer(HASH);
    return { hash: HASH, ledger: chain.ledger, value: null };
  };
  const net = {
    read: async () => ({ value: 1_000_000n * 10_000_000n }),
    submit: async () => ({ hash: HASH, done: { status: "SUCCESS" } }),
    invoke: async (_: string, fn: string, _args: unknown, _payer: Keypair, signers: Keypair[]) =>
      (fn in STATES ? move(fn, signers[0]!.publicKey()) : { hash: HASH, ledger: ++chain.ledger, value: null }),
    relay: async (func: xdr.HostFunction) =>
      (func.type === "hostFunctionTypeInvokeContract" ? move(String(func.invokeContract.functionName), WALLET) : { hash: HASH, ledger: ++chain.ledger, value: WALLET }),
    approvals: async (contract: string, fn: string, args: xdr.ScVal[]) => [new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
        address: Address.fromString(WALLET).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid(),
      })),
      rootInvocation: invocation(contract, fn, args, fn === "lock" ? [invocation(TOKEN, "transfer", [V.addr(WALLET), V.addr(contract), V.i128(chain.deals[0]!.amount)])] : []),
    })],
  };
  const issuer = Keypair.random();
  const ground = { net, chain, line: Keypair.random(), issuer, asset: new Asset("tNGN", issuer.publicKey()), token: TOKEN, wasmHash: "" } as unknown as Ground;
  const nothing = <T>() => new Feed<T>(async () => async () => ({ events: [], cursor: "0" }), () => false);
  const asked: string[] = [], example = sample(), live = new Answers({ ask: async (speech) => { asked.push(speech); return example.answer(speech)!; }, perDay: 9 });
  const visit = new Visit({ ground, answers: new Answers({ ask: null, perDay: 0 }), releases: nothing(), payments: nothing(), onError: () => {}, ...(o.phone ? { phone: { origin: "https://a.example", answers: live } } : {}) });
  const idle = async () => { while (visit.view().busy && !/Asking Stellar/.test(visit.view().busy!)) await new Promise((r) => setTimeout(r, 1)); };
  const talk = async (side: Side, id: string, inputs: object[]) => {
    let r = await visit.call(side, id, 0, {});
    for (const input of inputs) r = await visit.call(side, id, r.step, input);
    while (r.expect === "wait") r = await visit.call(side, id, r.step, {});
    return r.say;
  };
  await idle();
  return { visit, asked, chain, how, idle, talk };
}

/** The same, up to the page code. */
async function matched(o: { phone?: boolean } = {}) {
  const { visit, asked, chain, how, idle, talk } = await opened(o);
  await talk("farmer", "a", [{ speech: visit.sample.say("farmer") }, { keys: "1" }, { keys: "0000000101" }, { keys: "1" }]);
  const said = await talk("trader", "b", [{ keys: visit.view().deal!.number }, { keys: "2" }, { speech: visit.sample.say("trader-again") }, { keys: "1" }]);
  const code = /page code is ((?:\d ?){6})/.exec(said)![1]!.replaceAll(" ", "");
  const act = async (what: "lock" | "release") => { visit.act(what, code); await idle(); };
  const links = () => visit.view().log.filter((e) => /locks|releases/.test(e.what)).map((e) => e.link.slice(-64));
  return { visit, asked, chain, how, act, code, links };
}

test("a lost answer after the lock landed does not strand the test key", async () => {
  const { visit, how, act, links } = await matched();
  how.it = "landed";
  await act("lock");
  assert.deepEqual([visit.view().deal!.phase, visit.view().lockedBy, visit.view().problem, visit.view().busy], ["Locked", "test key", null, null]);
  await act("release");
  assert.equal(visit.view().deal!.phase, "Released");
  assert.deepEqual(links(), [HASH, HASH]);
});

test("a lock that lands later is found, and nothing else can start before that", async () => {
  const { visit, chain, how, act, links } = await matched();
  how.it = "late";
  await act("lock");
  assert.equal(visit.view().deal!.phase, "Open");
  assert.match(visit.view().problem!, /has not answered yet/);
  assert.throws(() => visit.act("lock", "1"), /has not answered the last step/);
  await assert.rejects(visit.ask("lock", "1"), /has not answered the last step/);
  await visit.poll();
  assert.equal(visit.view().deal!.phase, "Open");
  chain.deals[0]!.state = 1;
  await visit.poll();
  assert.deepEqual([visit.view().deal!.phase, visit.view().lockedBy, visit.view().busy, visit.view().problem, links().length], ["Locked", "test key", null, null, 1]);
});

test("a lock that never lands is given up, and is never shown as done", async (t: TestContext) => {
  const { visit, chain, how, act, links } = await matched(), now = Date.now();
  how.it = "gone";
  await act("lock");
  t.mock.method(Date, "now", () => now + 4 * 60_000);
  chain.now += 4 * 60;
  await visit.poll();
  assert.deepEqual([visit.view().deal!.phase, visit.view().busy, links().length], ["Open", null, 0]);
  assert.match(visit.view().problem!, /did not record that step/);
});

test("a lock that worked is found even if the deal could not be read back at once", async () => {
  const { visit, chain, act } = await matched(), read = chain.readDeal.bind(chain);
  chain.readDeal = async () => { throw new Error("down"); };
  await act("lock");
  assert.equal(visit.view().deal!.phase, "Open");
  chain.readDeal = read;
  await visit.poll();
  assert.equal(visit.view().deal!.phase, "Locked");
});

test("a lost answer does not strand the fingerprint, for the lock or the release", async () => {
  const { visit, how, code, links, chain } = await matched();
  const op = Operation.createCustomContract({ address: Address.fromString(chain.payout), wasmHash: Buffer.from(WALLET_CODE, "hex"), constructorArgs: [xdr.ScVal.scvVoid()] }).body;
  assert.ok(op.type === "invokeHostFunction");
  assert.equal((await visit.makeWallet(op.invokeHostFunctionOp.hostFunction.toXdr("base64"), [])).wallet, WALLET);
  how.it = "landed";
  for (const step of ["lock", "release"] as const) {
    const { entry } = await visit.ask(step, code);
    await visit.approve(step, entry);
    assert.deepEqual([visit.view().deal!.phase, visit.view().lockedBy], [step === "lock" ? "Locked" : "Released", "fingerprint"]);
  }
  assert.deepEqual(links(), [HASH, HASH]);
});

test("a real phone uses live AI and shares the deals on the page, within ten steps", async () => {
  const { visit, asked } = await matched({ phone: true });
  const example = visit.sample.say("farmer");
  assert.equal(visit.view().ai.live, false);
  assert.deepEqual(visit.view().phone, { address: `https://a.example/api/phone/${visit.phoneKey}/0`, onTheLine: false, steps: [] });
  const first = visit.view().deal!.number;
  let r = await visit.realCall("CA1", 0, {}, "+234");
  assert.equal(visit.view().phone!.onTheLine, true);
  for (const input of [{ speech: example }, { keys: "1" }, { keys: "0000000102" }, { keys: "1" }]) r = await visit.realCall("CA1", r.step, input, "+234");
  while (r.expect === "wait") r = await visit.realCall("CA1", r.step, {}, "+234");
  assert.match(r.say, /Your deal number is/);
  assert.equal(visit.view().phone!.onTheLine, false);
  const steps = visit.view().phone!.steps;
  assert.deepEqual(steps.slice(0, 5), ["Answered, asked for words or keys", steps[1]!, "Heard 1 key, asked for 3 keys", "Heard 10 keys, asked for 1 key", steps[4]!]);
  assert.match(steps.at(-1)!, /ended the call$/);
  assert.match(steps[1]!, /^Heard "[^"]+", asked for 1 key$/); // shown to this visit only, to see what the phone company heard
  assert.doesNotMatch(steps.join(), /0000/); // typed numbers are only counted
  await visit.realCall("CA1", r.step - 1, { keys: "1" }, "+234"); // the same step sent again adds no line
  assert.deepEqual(visit.view().phone!.steps, steps);
  assert.notEqual(visit.view().deal!.number, first);
  assert.deepEqual([asked.length, visit.view().ai.last], [1, "live"]);

  r = await visit.realCall("CA2", 0, {}, "+234");
  assert.deepEqual(visit.view().phone!.steps, ["Answered, asked for words or keys"]);
  for (let i = 0; i < 12 && r.expect !== "end"; i++) r = await visit.realCall("CA2", r.step, i === 0 ? { keys: visit.view().deal!.number } : i === 1 ? { keys: "2" } : i % 2 ? { keys: "2" } : { speech: example }, "+234");
  assert.deepEqual([r.step, r.expect], [10, "end"]);
  assert.match(r.say, /reached its limit/);
});

test("without a phone account a visit has no real phone", async () => {
  const { visit } = await matched();
  assert.equal(visit.view().phone, null);
  await assert.rejects(visit.realCall("CA1", 0, {}, "+234"));
});

test("the trader's app: find, compare, lock and release without a call", async () => {
  const { visit, idle } = await opened();
  let r = await visit.dial("d", 0, "");
  for (const keys of ["1", "1", "1", "10", "50000", "5", "101", "1"]) r = await visit.dial("d", r.step, keys);
  while (r.expect === "wait") r = await visit.dial("d", r.step, "");
  const { number } = visit.view().deal!, terms = visit.view().agreed!;
  assert.throws(() => visit.find(number === "111111" ? "222222" : "111111"), /do not know that number/);
  assert.deepEqual(visit.find(number), { number });
  await assert.rejects(visit.say(number, { ...terms, quantity: 0 }), /every part/);
  assert.deepEqual(await visit.say(number, { ...terms, unitPrice: 45_000 }), { is: "different", wrong: ["unitPrice"] });
  assert.deepEqual([visit.view().deal!.matched, visit.view().deals.length, visit.view().deal!.rows.filter((x) => x.differs).map((x) => x.label)], [false, 0, ["Price for one"]]);
  const same = await visit.say(number, { ...terms });
  assert.ok(same.is === "same");
  visit.act("lock", same.code); await idle();
  assert.deepEqual(visit.view().deals.map((d) => [d.number, d.phase, d.current]), [[number, "Locked", true]]);
  visit.act("release", ""); await idle();
  assert.equal(visit.view().deals[0]!.phase, "Released");
});

test("test money needs a linked practice account, and has a limit", async () => {
  const { visit, idle } = await opened();
  await visit.poll();
  assert.equal(visit.view().wallet!.money, "1,000,000 naira");
  assert.throws(() => visit.act("fund", ""), /Link a bank account first/);
  assert.throws(() => visit.bank("0123456789", true), /not a practice account/);
  const { name } = visit.bank("0000000102", false);
  assert.equal(visit.view().linked, null);
  visit.bank("0000000102", true);
  assert.deepEqual(visit.view().linked, { name, ending: "102" });
  for (let i = 0; i < 3; i++) { visit.act("fund", ""); await idle(); assert.equal(visit.view().problem, null); }
  assert.equal(visit.view().canFund, false);
  assert.throws(() => visit.act("fund", ""), /enough times/);
});
