import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Account, Address, Asset, Keypair, Operation, StrKey, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";
import { CHAINS, hookFor, STELLAR_DOMAIN, FORWARDER } from "@entrambi/core/cctp";
import { callFor, type Ask } from "@entrambi/core/approve";
import { MARGIN_SECONDS } from "@entrambi/core/status";
import { NoAnswer, V, type Network } from "@entrambi/core/stellar";
import { accounts, buyUsdc } from "@entrambi/testnet";
import { FakeChain } from "../../../packages/core/test/fake.ts";
import type { Ground } from "../server/ground.ts";
import { HOURLY, Missing, Payments, requestTerms } from "../server/payments.ts";
import { land } from "../server/travel.ts";
import { Sorry } from "../server/visit.ts";

const contract = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const HASH = "ab".repeat(32), TOKEN = contract(2), USDC_TOKEN = contract(5), USDC = new Asset("USDC", Keypair.random().publicKey()), SHOES = { amount: 45_000, for: "Running shoes" };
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
  const payer = Keypair.random(), issuer = Keypair.random(), sent: string[] = [], how = { lost: false, balance: null as bigint | null, slow: null as Promise<void> | null, holds: true, result: "SUCCESS", signed: null as { message: `0x${string}`; attestation: `0x${string}` } | null, used: false };
  const till = Keypair.random(), payout = Keypair.random().publicKey(), chainAt = (contractId: string) => Object.assign(new FakeChain(), { contractId, now: Date.now() / 1000, payout, payer: () => payer });
  const chain = chainAt(contract(1)), usdcChain = chainAt(contract(6)), chainOf = (id: string) => (id === usdcChain.contractId ? usdcChain : chain), fills = { n: 0 };
  const move = (chain: FakeChain, fn: string) => { Object.assign(chain.deals.at(-1)!, { state: { lock: 1, release: 2, refund: 3 }[fn] }); return { hash: HASH, ledger: ++chain.ledger, value: null }; };
  const net = {
    passphrase: chain.passphrase, server: { getAccount: async () => { throw new Error("no account"); } },
    read: async (_: string, fn: string) => { if (fn === "authorized") return { value: how.holds }; if (how.balance === null) throw new Error("no trustline"); return { value: how.balance }; },
    builder: async (source: string) => new TransactionBuilder(new Account(source, "1"), { fee: "100", networkPassphrase: chain.passphrase }).setTimeout(120),
    submit: async (_: string, make: () => Promise<Transaction>) => { await how.slow; const tx = await make(); sent.push(...tx.operations.map((o) => o.type)); return { hash: HASH, done: { status: how.result } }; },
    approvals: async (contract: string, fn: string, args: xdr.ScVal[], _: string, chain = chainOf(contract), token = chain === usdcChain ? USDC_TOKEN : TOKEN) => [new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: Address.fromString(chain.deals.at(-1)!.buyer!).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() })),
      rootInvocation: invocation({ contract, fn, args, inside: fn === "lock" ? [{ contract: token, fn: "transfer", args: [V.addr(chain.deals.at(-1)!.buyer!), V.addr(contract), V.i128(chain.deals.at(-1)!.amount)], inside: [] }] : [] }),
    })],
    relay: async (f: xdr.HostFunction) => { sent.push("relay"); if (f.type !== "hostFunctionTypeInvokeContract") throw new Error("not a call"); const r = move(chainOf(Address.fromScAddress(f.invokeContract.contractAddress).toString()), String(f.invokeContract.functionName)); if (how.lost) throw new NoAnswer(HASH); return r; },
    invoke: async (id: string, fn: string) => { sent.push(fn); if (fn === "mint_and_forward") { if (how.used) throw new Error("used"); how.used = true; } return fn === "refund" ? move(chainOf(id), fn) : { hash: HASH, ledger: ++chain.ledger, value: null }; },
  };
  const abroad: [number, string][] = [];
  const ground = { net, chain, signedBurn: async () => how.signed, abroad: { stock: async () => {}, pay: async (price: number, wallet: string) => { abroad.push([price, wallet]); return { chain: "arc", hash: BURN }; } }, line: Keypair.random(), issuer, asset: new Asset("tNGN", issuer.publicKey()), token: TOKEN, wasmHash: HASH,
    usdc: { chain: usdcChain, asset: USDC, token: USDC_TOKEN, giver: till, fill: async () => { fills.n += 1; }, gift: (to: string, amount: string) => buyUsdc({ usdc: USDC, to, amount, till: till.publicKey() }) },
  } as unknown as Ground;
  const payments = new Payments({ ground, onError: () => {}, ...(path ? { path } : {}) });
  const lock = async (id: string, wallet: string) => { const { ask } = await payments.ask(id, "lock", wallet, "a"); return payments.approve(id, "lock", wallet, entryFor(ask), "a"); };
  return { payments, abroad, chain, usdcChain, till, fills, sent, how, ground, lock };
}
/** A payment on another chain, and what Circle signs for it. The layout is Circle's, checked against real messages. */
const BURN = `0x${"7".repeat(64)}`;
const signedFor = (wallet: string, units: bigint, o: { from?: number; to?: number; fee?: bigint; forwarder?: string } = {}) => {
  const n = (x: bigint | number, bytes: number) => x.toString(16).padStart(bytes * 2, "0"), name = Buffer.from(StrKey.decodeContract(o.forwarder ?? FORWARDER)).toString("hex");
  const header = [n(1, 4), n(o.from ?? 26, 4), n(o.to ?? STELLAR_DOMAIN, 4), n(9, 32), n(1, 32), n(2, 32), name, n(1000, 4), n(1000, 4)];
  return { message: `0x${[...header, n(1, 4), n(3, 32), name, n(units, 32), n(4, 32), n(5, 32), n(o.fee ?? 0n, 32), n(0, 32), hookFor(wallet)].join("")}` as const, attestation: "0xabcd" as const };
};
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

test("a page that asks twice for the same new wallet still gets it", async () => {
  const { payments, ground, how } = setUp(), { id } = await payments.create(SHOES, "a"), wallet = Keypair.random().publicKey();
  const looks = (...found: boolean[]) => { (ground.net.server as unknown as { getAccount: () => Promise<unknown> }).getAccount = async () => { if (!found.shift()) throw new Error("no account"); return {}; }; };
  how.result = "FAILED"; looks(false, true); // the other request made it in between
  assert.ok((await payments.wallet(id, wallet, "a")).tx);
  looks(false, false);
  await assert.rejects(payments.wallet(id, wallet, "a"), /could not make/);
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

const SHOES_USDC = { amount: 30, for: "Running shoes", currency: "USDC" };

test("a USDC payment uses its own contract, from the lock to the seller's own account", async () => {
  const { payments, chain, usdcChain, lock, how } = setUp(), seller = Keypair.random().publicKey(), wallet = Keypair.random().publicKey();
  how.balance = 0n; // the seller can hold USDC
  const made = await payments.create({ ...SHOES_USDC, pay_to: seller }, "a"), { id } = made;
  assert.deepEqual([made.currency, made.amount, made.pay_to, made.contract], ["USDC", 30, seller, usdcChain.contractId]);
  assert.deepEqual([chain.opened, usdcChain.opened, usdcChain.deals[0]!.payout, usdcChain.deals[0]!.amount], [0, 1, seller, 300_000_000n]);
  const { ask } = await payments.ask(id, "lock", wallet, "a");
  assert.deepEqual([ask.token, ask.contractId, ask.payout], [USDC_TOKEN, usdcChain.contractId, seller]);
  assert.equal((await lock(id, wallet)).status, "locked");
  const release = await payments.ask(id, "release", wallet, "a");
  assert.equal(release.ask.payout, seller);
  assert.equal((await payments.approve(id, "release", wallet, entryFor(release.ask), "a")).status, "paid");
  // Without an account of their own, the seller is our practice one. Naira is as before.
  assert.equal((await payments.create(SHOES_USDC, "a")).pay_to, usdcChain.payout);
  const naira = await payments.create(SHOES, "a");
  assert.deepEqual([naira.currency, naira.contract, naira.pay_to], ["NGN", chain.contractId, chain.payout]);
});

test("USDC money goes back through its own contract", async () => {
  const { payments, chain, usdcChain, lock } = setUp(), { id } = await payments.create(SHOES_USDC, "a");
  await lock(id, Keypair.random().publicKey());
  const real = Date.now, later = real() + 12 * 86400_000;
  Date.now = () => later;
  chain.now = usdcChain.now = later / 1000;
  try { assert.equal((await payments.refund(id, "a")).status, "returned"); } finally { Date.now = real; }
});

test("a request for USDC is checked before anything is recorded", async () => {
  const { payments, usdcChain, how } = setUp(), seller = Keypair.random().publicKey();
  for (const amount of [0, 1.5, 101]) await assert.rejects(payments.create({ ...SHOES_USDC, amount }, "a"), sorry(/whole number of USDC, from 1 to 100/));
  await assert.rejects(payments.create({ ...SHOES_USDC, currency: "usd" }, "a"), sorry(/"NGN" or "USDC"/));
  for (const bad of ["G123", "", 5, null, contract(1)]) await assert.rejects(payments.create({ ...SHOES_USDC, pay_to: bad }, "a"), sorry(/pay_to/), String(bad));
  await assert.rejects(payments.create({ ...SHOES, pay_to: seller }, "a"), sorry(/pay_to/));
  await assert.rejects(payments.create({ ...SHOES_USDC, pay_to: USDC.getIssuer() }, "a"), sorry(/destroyed/));
  how.holds = false;
  await assert.rejects(payments.create({ ...SHOES_USDC, pay_to: seller }, "a"), sorry(/not allowed to hold/));
  assert.equal(usdcChain.opened, 0);
});

test("a buyer's wallet gets real test USDC, bought for the exact price", async () => {
  const { payments, till, fills, sent, how, usdcChain } = setUp(), key = Keypair.random(), wallet = key.publicKey(), { id } = await payments.create(SHOES_USDC, "a");
  const { tx } = await payments.wallet(id, wallet, "a"), mine = TransactionBuilder.fromXDR(tx!, usdcChain.passphrase) as Transaction, [trust, buy] = mine.operations;
  assert.ok(trust?.type === "changeTrust" && buy?.type === "pathPaymentStrictReceive");
  assert.deepEqual([(trust.line as Asset).getIssuer(), buy.source, buy.destination, buy.destAsset.getIssuer(), Number(buy.destAmount), Number(buy.sendMax)], [USDC.getIssuer(), till.publicKey(), wallet, USDC.getIssuer(), 30, 600]);
  assert.ok(mine.signatures.some((s) => till.verify(mine.hash(), s.signature.toBytes())));
  assert.equal(fills.n, 1);
  mine.sign(key);
  how.result = "FAILED";
  await assert.rejects(payments.walletReady(id, wallet, mine.toXDR()), sorry(/test exchange/));
  // A wallet that already takes USDC is only topped up, and a full one is left alone.
  how.result = "SUCCESS";
  how.balance = 0n;
  assert.deepEqual(await payments.wallet(id, wallet, "a"), { tx: null });
  assert.deepEqual([sent.at(-1), usdcChain.deals[0]!.buyer], ["pathPaymentStrictReceive", wallet]);
  how.balance = 300_000_000n;
  const before = sent.length;
  await payments.wallet(id, wallet, "a");
  assert.equal(sent.length, before);
});

test("one visitor can take only so much test USDC", async () => {
  const { payments, how } = setUp(), { id } = await payments.create(SHOES_USDC, "a");
  how.balance = 0n;
  for (let i = 0; i < HOURLY.usdc; i++) await payments.wallet(id, Keypair.random().publicKey(), "a");
  await assert.rejects(payments.wallet(id, Keypair.random().publicKey(), "a"), sorry(/wait an hour/));
});

test("a USDC link still knows its money and its seller after a restart", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "entrambi-usdc-")), "payments.json"), { payments, ground, usdcChain, how } = setUp(path), seller = Keypair.random().publicKey();
  how.balance = 0n;
  const { id } = await payments.create({ ...SHOES_USDC, pay_to: seller }, "a"), seen = await new Payments({ ground, onError: () => {}, path }).view(id);
  assert.deepEqual([seen.currency, seen.pay_to, seen.contract, seen.status], ["USDC", seller, usdcChain.contractId, "waiting"]);
});

test("a payment from another chain arrives, then locks", async () => {
  const { payments, abroad, how, sent, lock, usdcChain } = setUp(), { id } = await payments.create(SHOES_USDC, "a"), wallet = Keypair.random().publicKey();
  const { tx } = await payments.wallet(id, wallet, "a", true), mine = TransactionBuilder.fromXDR(tx!, usdcChain.passphrase) as Transaction;
  assert.deepEqual([mine.operations.map((o) => o.type), mine.signatures.length], [["changeTrust"], 0]); // no gift
  how.balance = 0n;
  const before = sent.length;
  assert.deepEqual(await payments.wallet(id, wallet, "a", true), { tx: null });
  assert.equal(sent.length, before);
  assert.deepEqual(await payments.payAbroad(id, wallet, "a"), { chain: "arc", hash: BURN });
  assert.deepEqual(abroad, [[30, wallet]]);
  assert.deepEqual(await payments.arrive(id, wallet, "arc", BURN), { arrived: false });
  how.signed = signedFor(wallet, 30_000_000n);
  assert.deepEqual(await payments.arrive(id, wallet, "arc", BURN), { arrived: true });
  assert.equal(sent.at(-1), "mint_and_forward");
  assert.deepEqual((await payments.view(id)).transactions.map((t) => [t.what, t.link]), [["The buyer pays on Arc", `${CHAINS.arc.explorer}/tx/${BURN}`], ["The USDC arrives on Stellar from Arc", `https://stellar.expert/explorer/testnet/tx/${HASH}`]]);
  // The page may ask twice, and anyone may have carried the message first.
  how.balance = 300_000_000n;
  assert.deepEqual(await payments.arrive(id, wallet, "arc", BURN), { arrived: true });
  assert.equal((await payments.view(id)).transactions.length, 2);
  assert.equal((await lock(id, wallet)).status, "locked");
});

test("a payment from another chain is refused unless it is the one for this wallet", async () => {
  const { payments, how, sent } = setUp(), wallet = Keypair.random().publicKey(), { id } = await payments.create(SHOES_USDC, "a"), naira = await payments.create(SHOES, "a");
  for (const [w, chain, hash] of [["G1", "arc", BURN], [wallet, "solana", BURN], [wallet, "toString", BURN], [wallet, "arc", "0x12"], [wallet, "arc", `${BURN}/../x`]] as const) await assert.rejects(payments.arrive(id, w, chain, hash), sorry(/not a payment we can follow/));
  await assert.rejects(payments.arrive(naira.id, wallet, "arc", BURN), sorry(/Only a USDC payment/));
  await assert.rejects(payments.payAbroad(naira.id, wallet, "a"), sorry(/Only a USDC payment/));
  await assert.rejects(payments.payAbroad(id, "G1", "a"), sorry(/not a Stellar address/));
  for (const bad of [signedFor(Keypair.random().publicKey(), 30_000_000n), signedFor(wallet, 30_000_000n, { from: 6 }), signedFor(wallet, 30_000_000n, { to: 0 }), signedFor(wallet, 30_000_000n, { forwarder: contract(9) })]) {
    how.signed = bad;
    await assert.rejects(payments.arrive(id, wallet, "arc", BURN), sorry(/for another wallet/));
  }
  assert.ok(!sent.includes("mint_and_forward"));
  how.signed = signedFor(wallet, 30_000_000n, { fee: 1n });
  await assert.rejects(payments.arrive(id, wallet, "arc", BURN), sorry(/Less than the price/));
  // A message that failed for another reason is not called a success.
  const { ground } = setUp(), net = { ...ground.net, invoke: async () => { throw new Error("down"); }, read: async () => ({ value: 5n }) } as unknown as Network;
  await assert.rejects(land({ net, payer: Keypair.random(), token: USDC_TOKEN, chain: "arc", hash: BURN, wallet, signed: async () => signedFor(wallet, 30_000_000n) }), /down/);
  for (let i = 0; i < HOURLY.abroad; i++) await payments.payAbroad(id, wallet, "b");
  await assert.rejects(payments.payAbroad(id, wallet, "b"), sorry(/wait an hour/));
});

test("a seller can be paid into a practice bank account", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "entrambi-bank-")), "payments.json"), { payments, ground, usdcChain, how } = setUp(path);
  how.balance = 0n;
  const made = await payments.create({ ...SHOES, bank_account: "0000000102" }, "a");
  assert.deepEqual(made.bank, { name: "Funke Ibrahim", ending: "102" });
  assert.deepEqual((await new Payments({ ground, onError: () => {}, path }).view(made.id)).bank, made.bank);
  assert.deepEqual((await payments.create({ ...SHOES_USDC, bank_account: "0000000103" }, "a")).bank, { name: "Musa Eze", ending: "103" });
  const seller = Keypair.random().publicKey();
  assert.equal((await payments.create({ ...SHOES_USDC, pay_to: seller }, "a")).bank, null);
  for (const bad of ["0123456789", "101", 101, ""]) await assert.rejects(payments.create({ ...SHOES, bank_account: bad }, "a"), sorry(/practice account/), String(bad));
  await assert.rejects(payments.create({ ...SHOES_USDC, pay_to: seller, bank_account: "0000000101" }, "a"), sorry(/not both/));
  assert.equal(usdcChain.opened, 2);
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
