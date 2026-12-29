import assert from "node:assert/strict";
import test from "node:test";
import { Address, Contract, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { approvalProblem, askProblem, callCount, callFor, readAsk, signedProblem, type Ask } from "../src/approve.ts";
import { refundAfter } from "../src/status.ts";
import { Network, TESTNET, V } from "../src/stellar.ts";

const contract = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const ask: Ask = {
  step: "lock", passphrase: "Test SDF Network ; September 2015", contractId: contract(1), token: contract(2), wallet: contract(3),
  id: "7", payout: Keypair.random().publicKey(), payoutId: "42", refundAfter: refundAfter("2026-12-29"),
  terms: { item: "maize", quantity: 10, unit: "bag", unitPrice: 50_000, deliverBy: "2026-12-29" }, salt: "ab".repeat(32),
};
type Call = ReturnType<typeof callFor>;
const invocation = (c: Call): xdr.SorobanAuthorizedInvocation => new xdr.SorobanAuthorizedInvocation({
  function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(c.contract).toScAddress(), functionName: c.fn, args: c.args,
  })),
  subInvocations: c.inside.map(invocation),
});
const known = { step: ask.step, passphrase: ask.passphrase, wallet: ask.wallet, code: "aa", published: "aa", currency: "NGN", usdc: contract(5) } as const;
const entry = (c: Call, wallet = ask.wallet, last = 0) => new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
    address: Address.fromString(wallet).toScAddress(), nonce: 1n, signatureExpirationLedger: last, signature: xdr.ScVal.scvVoid(),
  })),
  rootInvocation: invocation(c),
});

test("the exact lock and the exact release are fine", () => {
  assert.equal(approvalProblem(entry(callFor(ask)), ask), null);
  const release: Ask = { ...ask, step: "release" };
  assert.equal(approvalProblem(entry(callFor(release)), release), null);
  assert.deepEqual([callCount(entry(callFor(ask)).rootInvocation), callCount(entry(callFor(release)).rootInvocation)], [2, 1]);
});

test("a server that changes anything is caught before the finger", () => {
  const other = Keypair.random().publicKey();
  const changes: [string, Partial<Ask>][] = [
    ["price", { terms: { ...ask.terms, unitPrice: 60_000 } }], ["quantity", { terms: { ...ask.terms, quantity: 11 } }],
    ["date", { terms: { ...ask.terms, deliverBy: "2026-12-30" } }], ["produce", { terms: { ...ask.terms, item: "rice" } }],
    ["contract", { contractId: contract(9) }], ["token", { token: contract(9) }], ["deal", { id: "8" }],
    ["payout account", { payout: other }], ["farmer", { payoutId: "43" }], ["deadline", { refundAfter: ask.refundAfter + 1 }], ["step", { step: "release" }],
  ];
  for (const [what, change] of changes) assert.equal(approvalProblem(entry(callFor({ ...ask, ...change })), ask), "it is not the deal you agreed", what);
  assert.equal(approvalProblem(entry(callFor(ask), contract(9)), ask), "it is for another wallet");
});

test("if a server changes the deal and the approval together, the trader reads the changed deal", () => {
  const changed: Ask = { ...ask, terms: { ...ask.terms, unitPrice: 60_000 } };
  assert.equal(approvalProblem(entry(callFor(changed)), changed), null);
  assert.equal(readAsk(ask), "10 bags of maize, 50,000 naira for one bag. Total 500,000 naira. Deliver by Tuesday 29 December. If you do not release it, the money can come back to you after Thursday 31 December.");
  assert.match(readAsk(changed), /60,000 naira for one bag\. Total 600,000 naira/);
  assert.doesNotMatch(readAsk({ ...ask, step: "release" }), /come back/);
});

// In these, our server changes the request and the approval together, so they agree with each other.
test("a contract that does not run the published code is refused", () => {
  const theirs: Ask = { ...ask, contractId: contract(9) };
  assert.equal(approvalProblem(entry(callFor(theirs)), theirs), null);
  assert.equal(askProblem(theirs, { ...known, code: "bb" }), "the contract does not run the code we published");
  assert.equal(askProblem(theirs, { ...known, code: null }), "the contract does not run the code we published");
  assert.equal(askProblem(ask, known), null);
});

test("a refund date that does not follow from the delivery date is refused", () => {
  for (const seconds of [1, 86400 * 20, -86400]) {
    const later: Ask = { ...ask, refundAfter: ask.refundAfter + seconds };
    assert.equal(approvalProblem(entry(callFor(later)), later), null);
    assert.equal(askProblem(later, known), "the refund date does not fit the delivery date");
  }
});

test("naira on the page can never become USDC in the approval, or the other way round", () => {
  const usdc: Ask = { ...ask, token: known.usdc };
  assert.equal(askProblem(usdc, { ...known, currency: "USDC" }), null);
  assert.equal(askProblem(usdc, known), "it moves another kind of money");
  assert.equal(askProblem(ask, { ...known, currency: "USDC" }), "it moves another kind of money");
});

test("another step, network or wallet is refused", () => {
  assert.equal(askProblem({ ...ask, step: "release" }, known), "it is for another step");
  assert.equal(askProblem({ ...ask, passphrase: "other" }, known), "it is for another step");
  assert.equal(askProblem({ ...ask, wallet: contract(9) }, known), "it is for another wallet");
});

test("a signed approval must end when we said", () => {
  assert.equal(signedProblem(entry(callFor(ask), ask.wallet, 1060), ask, 1060), null);
  assert.equal(signedProblem(entry(callFor(ask), ask.wallet, 9_999_999), ask, 1060), "it lasts for a different time");
  assert.equal(signedProblem(entry(callFor({ ...ask, id: "8" }), ask.wallet, 1060), ask, 1060), "it is not the deal you agreed");
});

test("nothing extra can ride along", () => {
  const lock = callFor(ask), steal: Call = { contract: ask.token, fn: "transfer", args: [V.addr(ask.wallet), V.addr(contract(9)), V.i128(1n)], inside: [] };
  assert.notEqual(approvalProblem(entry({ ...lock, inside: [...lock.inside, steal] }), ask), null);
  assert.notEqual(approvalProblem(entry({ ...lock, inside: [steal] }), ask), null);
  assert.notEqual(approvalProblem(entry({ ...lock, inside: [] }), ask), null);
});

test("another function with the same inputs is caught", () => {
  const release: Ask = { ...ask, step: "release" };
  assert.equal(approvalProblem(entry({ ...callFor(release), fn: "name_buyer" }), release), "it is not the deal you agreed");
});

test("our fee payer cannot be asked to approve anything", async () => {
  const net = new Network(TESTNET), payer = Keypair.random();
  const byPayer = new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: invocation(callFor(ask)) });
  assert.equal(approvalProblem(byPayer, ask), "it is not an approval by one wallet");
  const op = new Contract(ask.contractId).call("lock").body;
  assert.ok(op.type === "invokeHostFunction");
  await assert.rejects(net.relay(op.invokeHostFunctionOp.hostFunction, [byPayer], payer), /the fee payer approves nothing/);
});
