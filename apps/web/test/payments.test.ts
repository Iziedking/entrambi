import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Account, Address, Asset, Keypair, Operation, StrKey, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";
import { callFor, type Ask } from "@entrambi/core/approve";
import { MARGIN_SECONDS } from "@entrambi/core/status";
import { NoAnswer, V, type Network } from "@entrambi/core/stellar";
import { accounts } from "@entrambi/testnet";
import { FakeChain } from "../../../packages/core/test/fake.ts";
import type { Ground } from "../server/ground.ts";
import { HOURLY, Missing, Payments, requestTerms } from "../server/payments.ts";
import { Sorry } from "../server/visit.ts";

const HASH = "ab".repeat(32), TOKEN = StrKey.encodeContract(new Uint8Array(32).fill(2)), SHOES = { amount: 45_000, for: "Running shoes" };
const invocation = (c: { contract: string; fn: string; args: xdr.ScVal[]; inside: typeof c[] }): xdr.SorobanAuthorizedInvocation => new xdr.SorobanAuthorizedInvocation({
  function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: Address.fromString(c.contract).toScAddress(), functionName: c.fn, args: c.args })),
  subInvocations: c.inside.map(invocation),
});
/** What a buyer's device would send for `ask`. */
const entryFor = (ask: Ask, wallet = ask.wallet) => new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: Address.fromString(wallet).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() })),
  rootInvocation: invocation(callFor(ask)),
}).toXdr("base64");

function setUp(path?: string) {
  const payer = Keypair.random(), issuer = Keypair.random(), sent: string[] = [], how = { lost: false, balance: null as bigint | null, slow: null as Promise<void> | null };
  const chain = Object.assign(new FakeChain(), { passphrase: "Test SDF Network ; September 2015", payout: Keypair.random().publicKey(), payer: () => payer });
  chain.now = Date.now() / 1000;
  const move = (fn: string) => { Object.assign(chain.deals.at(-1)!, { state: { lock: 1, release: 2, refund: 3 }[fn] }); return { hash: HASH, ledger: ++chain.ledger, value: null }; };
  const net = {
    server: { getAccount: async () => { throw new Error("no account"); } },
    read: async () => { if (how.balance === null) throw new Error("no trustline"); return { value: how.balance }; },
    builder: async (source: string) => new TransactionBuilder(new Account(source, "1"), { fee: "100", networkPassphrase: chain.passphrase }).setTimeout(120),
    submit: async (_: string, make: () => Promise<Transaction>) => { await how.slow; const tx = await make(); sent.push(...tx.operations.map((o) => o.type)); return { hash: HASH, done: { status: "SUCCESS" } }; },
    approvals: async (contract: string, fn: string, args: xdr.ScVal[]) => [new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: Address.fromString(chain.deals.at(-1)!.buyer!).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() })),
      rootInvocation: invocation({ contract, fn, args, inside: fn === "lock" ? [{ contract: TOKEN, fn: "transfer", args: [V.addr(chain.deals.at(-1)!.buyer!), V.addr(contract), V.i128(chain.deals.at(-1)!.amount)], inside: [] }] : [] }),
    })],
    relay: async (f: xdr.HostFunction) => { sent.push("relay"); const r = move(f.type === "hostFunctionTypeInvokeContract" ? String(f.invokeContract.functionName) : ""); if (how.lost) throw new NoAnswer(HASH); return r; },
    invoke: async (_: string, fn: string) => { sent.push(fn); return fn === "refund" ? move(fn) : { hash: HASH, ledger: ++chain.ledger, value: null }; },
  };
  const ground = { net, chain, line: Keypair.random(), issuer, asset: new Asset("tNGN", issuer.publicKey()), token: TOKEN, wasmHash: HASH } as unknown as Ground;
  const payments = new Payments({ ground, onError: () => {}, ...(path ? { path } : {}) });
  const lock = async (id: string, wallet: string) => { const { ask } = await payments.ask(id, "lock", wallet, "a"); return payments.approve(id, "lock", wallet, entryFor(ask), "a"); };
  return { payments, chain, sent, how, ground, lock };
}
const sorry = (words: RegExp) => (e: unknown) => e instanceof Sorry && words.test(e.message);

test("a request must have a sensible price, a name and a date", () => {
  const now = Date.parse("2026-12-28T23:30:00Z"); // already the 29th in Lagos
  assert.deepEqual(requestTerms({ amount: 45_000, for: "  Running\u0000\n shoes\u202e " }, now), { item: "Running shoes", quantity: 1, unit: "order", unitPrice: 45_000, deliverBy: "2027-01-05" });
  for (const amount of [0, -5, 1.5, "45000", NaN, 10_000_001, undefined]) assert.throws(() => requestTerms({ for: "x", amount }, now), sorry(/amount/), String(amount));
  for (const what of ["", " \n ", "x".repeat(81), 5, undefined]) assert.throws(() => requestTerms({ amount: 5, for: what }, now), sorry(/"for"/));
  for (const by of ["2026-12-28", "2027-01-26", "2027-02-30", "soon", 5, null].filter((x) => x !== null)) assert.throws(() => requestTerms({ ...SHOES, deliver_by: by }, now), sorry(/deliver_by/), String(by));
  assert.equal(requestTerms({ ...SHOES, deliver_by: "2026-12-29" }, now).deliverBy, "2026-12-29");
  assert.throws(() => requestTerms({ ...SHOES, deliver_by: "2027-02-30" }, Date.parse("2027-02-20T09:00:00Z")), sorry(/deliver_by/));
  assert.equal(requestTerms({ ...SHOES, deliver_by: "2027-01-25" }, now).deliverBy, "2027-01-25");
});

test("a payment goes from waiting to locked to paid, and only then may the goods change hands", async () => {
  const { payments, lock } = setUp(), wallet = Keypair.random().publicKey(), made = await payments.create(SHOES, "a"), { id } = made;
  assert.match(id, /^[\w-]{16}$/);
  assert.deepEqual([made.status, made.safe_to_send, made.safe_to_hand_over, made.amount, made.for, made.test], ["waiting", false, false, 45_000, "Running shoes", true]);
  const locked = await lock(id, wallet);
  assert.deepEqual([locked.status, locked.safe_to_send, locked.safe_to_hand_over, locked.buyer], ["locked", true, false, wallet]);
  const { ask } = await payments.ask(id, "release", wallet, "a"), paid = await payments.approve(id, "release", wallet, entryFor(ask), "a");
  assert.deepEqual([paid.status, paid.safe_to_send, paid.safe_to_hand_over], ["paid", true, true]);
  assert.deepEqual(paid.transactions.map((t) => [t.result, t.link.slice(-64)]), [["done", HASH], ["done", HASH]]);
  await assert.rejects(payments.ask(id, "lock", wallet, "a"), sorry(/not waiting/));
  await assert.rejects(payments.view("0123456789abcdef"), Missing);
});

test("the answer never says yes when Stellar is silent or the deadline is close", async () => {
  const { payments, chain, lock } = setUp(), { id } = await payments.create(SHOES, "a");
  await lock(id, Keypair.random().publicKey());
  chain.down = true;
  const blind = await payments.view(id, true);
  assert.deepEqual([blind.status, blind.safe_to_send, blind.safe_to_hand_over], ["unknown", false, false]);
  chain.down = false;
  chain.deals[0]!.refund_after = BigInt(Math.floor(chain.now) + 3600);
  const near = await payments.view(id, true);
  assert.deepEqual([near.status, near.safe_to_send], ["locked", false]);
  chain.deals[0]!.refund_after = BigInt(Math.floor(chain.now) - 1);
  assert.match((await payments.view(id, true)).message, /deadline has passed/);
});

test("our server sends only the exact approval, from the wallet that locked", async () => {
  const { payments, sent } = setUp(), wallet = Keypair.random().publicKey(), thief = Keypair.random().publicKey(), { id } = await payments.create(SHOES, "a");
  const { ask } = await payments.ask(id, "lock", wallet, "a");
  for (const bad of [{ ...ask, terms: { ...ask.terms, unitPrice: 1 } }, { ...ask, payoutId: "7" }, { ...ask, step: "release" as const }]) await assert.rejects(payments.approve(id, "lock", wallet, entryFor(bad), "a"), sorry(/something else/));
  await assert.rejects(payments.approve(id, "lock", wallet, entryFor(ask, thief), "a"), sorry(/something else/));
  await assert.rejects(payments.approve(id, "lock", wallet, "nonsense", "a"), sorry(/could not be read/));
  assert.deepEqual(sent, []);
  await payments.approve(id, "lock", wallet, entryFor(ask), "a");
  await assert.rejects(payments.ask(id, "release", thief, "a"), sorry(/Only the buyer/));
  await assert.rejects(payments.refund(id, "a"), sorry(/deadline has not passed/));
});

test("money that nobody released goes back after the deadline", async () => {
  const { payments, chain, sent, lock } = setUp(), { id } = await payments.create(SHOES, "a");
  await assert.rejects(payments.refund(id, "a"), sorry(/no locked money/));
  await lock(id, Keypair.random().publicKey());
  // Stellar's clock moves on, and ours with it.
  const real = Date.now, later = real() + 12 * 86400_000;
  Date.now = () => later;
  chain.now = later / 1000;
  try { assert.equal((await payments.refund(id, "a")).status, "returned"); } finally { Date.now = real; }
  assert.equal(sent.at(-1), "refund");
});

test("a new wallet is signed on the buyer's device, and nothing else is accepted", async () => {
  const { payments, chain, sent, how } = setUp(), key = Keypair.random(), wallet = key.publicKey(), { id } = await payments.create(SHOES, "a");
  await assert.rejects(payments.wallet(id, "G123", "a"), sorry(/not a Stellar address/));
  const { tx } = await payments.wallet(id, wallet, "a"), mine = TransactionBuilder.fromXDR(tx!, chain.passphrase) as Transaction;
  assert.deepEqual([sent, mine.source, mine.operations.map((o) => o.type)], [["createAccount"], wallet, ["changeTrust", "payment"]]);
  const other = new TransactionBuilder(new Account(wallet, "1"), { fee: "100", networkPassphrase: chain.passphrase }).addOperation(Operation.bumpSequence({ bumpTo: "9" })).setTimeout(9).build();
  await assert.rejects(payments.walletReady(id, wallet, other.toXDR()), sorry(/not the wallet we prepared/));
  await assert.rejects(payments.walletReady(id, wallet, "nonsense"), sorry(/could not be read/));
  mine.sign(key);
  await payments.walletReady(id, wallet, mine.toXDR());
  assert.deepEqual([sent.slice(1), chain.deals[0]!.buyer], [["changeTrust", "payment"], wallet]);
  await assert.rejects(payments.walletReady(id, wallet, mine.toXDR()), sorry(/not the wallet we prepared/));
  // The same wallet again, with enough money, needs nothing new.
  how.balance = 45_000n * 10_000_000n;
  const next = await payments.create(SHOES, "a");
  assert.deepEqual(await payments.wallet(next.id, wallet, "a"), { tx: null });
  assert.equal(sent.length, 3);
  how.balance -= 1n;
  await payments.wallet(next.id, wallet, "a");
  assert.equal(sent.at(-1), "transfer");
});

test("a lost answer is not shown as done, and the next look finds the truth", async () => {
  const { payments, how } = setUp(), wallet = Keypair.random().publicKey(), { id } = await payments.create(SHOES, "a"), { ask } = await payments.ask(id, "lock", wallet, "a");
  how.lost = true;
  await assert.rejects(payments.approve(id, "lock", wallet, entryFor(ask), "a"), sorry(/keeps checking/));
  const seen = await payments.view(id, true);
  assert.deepEqual([seen.status, seen.transactions], ["locked", []]);
});

test("visitors have hourly limits, counted one by one", async () => {
  const { payments, chain, how } = setUp();
  for (let i = 0; i < HOURLY.create; i++) await payments.create(SHOES, "a");
  await assert.rejects(payments.create(SHOES, "a"), sorry(/wait an hour/));
  const { id } = await payments.create(SHOES, "b");
  assert.equal(chain.opened, HOURLY.create + 1);
  // Naming a wallet costs us a fee, by either way in.
  how.balance = 10n ** 15n;
  for (let i = 0; i < HOURLY.wallet; i++) await (i % 2 ? payments.wallet(id, Keypair.random().publicKey(), "c") : payments.ask(id, "lock", Keypair.random().publicKey(), "c"));
  await assert.rejects(payments.wallet(id, Keypair.random().publicKey(), "c"), sorry(/wait an hour/));
  await assert.rejects(payments.ask(id, "lock", Keypair.random().publicKey(), "c"), sorry(/wait an hour/));
});

test("visitors who ask together share one reading of Stellar", async () => {
  const { payments, chain } = setUp(), { id } = await payments.create(SHOES, "a");
  let reads = 0;
  const real = chain.readDeal.bind(chain);
  chain.readDeal = (x) => { reads += 1; return real(x); };
  await payments.view(id, true);
  await Promise.all(Array.from({ length: 20 }, () => payments.view(id)));
  assert.equal(reads, 1);
});

test("nobody can lock money once it is too late to send the goods", async (t) => {
  const { payments, chain, sent } = setUp(), wallet = Keypair.random(), address = wallet.publicKey(), { id, refund_after } = await payments.create(SHOES, "a");
  const last = Date.parse(refund_after) / 1000 - MARGIN_SECONDS, old = sorry(/too old. Ask the seller for a new link/);
  const { ask } = await payments.ask(id, "lock", address, "a"), { tx } = await payments.wallet(id, address, "a"), before = [...sent];
  // Stellar's clock moves on, and ours with it.
  const at = (now: number) => { chain.now = now; t.mock.method(Date, "now", () => now * 1000); };
  at(last);
  await assert.rejects(payments.wallet(id, address, "a"), old);
  await assert.rejects(payments.walletReady(id, address, tx!), old);
  await assert.rejects(payments.ask(id, "lock", address, "a"), old);
  await assert.rejects(payments.approve(id, "lock", address, entryFor(ask), "a"), old);
  assert.deepEqual(sent, before);
  at(last - 1);
  await payments.ask(id, "lock", address, "a");
  const locked = await payments.approve(id, "lock", address, entryFor(ask), "a");
  assert.deepEqual([locked.status, locked.safe_to_send], ["locked", true]);
  // Late is only for locking. The buyer can still release.
  at(last + 1);
  const release = await payments.ask(id, "release", address, "a");
  assert.equal((await payments.approve(id, "release", address, entryFor(release.ask), "a")).status, "paid");
});

test("a finished payment is not read from Stellar again", async () => {
  const { payments, chain, lock } = setUp(), wallet = Keypair.random().publicKey(), { id } = await payments.create(SHOES, "a");
  let reads = 0;
  const real = chain.readDeal.bind(chain);
  chain.readDeal = (x) => { reads += 1; return real(x); };
  await lock(id, wallet);
  reads = 0;
  await payments.view(id, true);
  await payments.view(id, true);
  assert.equal(reads, 2);
  const { ask } = await payments.ask(id, "release", wallet, "a");
  await payments.approve(id, "release", wallet, entryFor(ask), "a");
  reads = 0;
  assert.equal((await payments.view(id, true)).status, "paid");
  assert.equal(reads, 0);
});

test("payment links still work after a restart", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "entrambi-pay-")), "payments.json"), { payments, ground } = setUp(path), { id } = await payments.create(SHOES, "a");
  const again = new Payments({ ground, onError: () => {}, path });
  assert.deepEqual([(await again.view(id)).for, (await again.view(id)).status], ["Running shoes", "waiting"]);
});

test("our server is seen trying to steal, a limited number of times, and only from a lock", async () => {
  const { payments, how, lock } = setUp(), { id } = await payments.create(SHOES, "a");
  await assert.rejects(payments.steal(id, "a"), sorry(/no locked money/));
  let finish = () => {};
  how.slow = new Promise((r) => { finish = r; });
  await lock(id, Keypair.random().publicKey());
  await payments.steal(id, "a");
  await assert.rejects(payments.steal(id, "a"), sorry(/already trying/));
  finish();
  await new Promise((r) => setTimeout(r, 20));
  await payments.steal(id, "a");
  await new Promise((r) => setTimeout(r, 20));
  await assert.rejects(payments.steal(id, "a"), sorry(/enough times/));
});

test("a slow faucet is asked again for a new test account", async () => {
  const asked: string[] = [];
  const net = (slow: number) => ({ server: { fundAddress: async (who: string) => { asked.push(who); if (asked.length <= slow) throw new Error("timeout of 10000ms exceeded"); } } }) as unknown as Network;
  const { payer } = await accounts(net(2), ["payer"]);
  assert.equal(new Set(asked).size, 3); // never the same account twice
  assert.equal(payer.publicKey(), asked[2]);
  asked.length = 0;
  await assert.rejects(accounts(net(99), ["payer"]), /timeout/);
  assert.equal(asked.length, 4);
});
