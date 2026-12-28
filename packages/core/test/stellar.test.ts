import assert from "node:assert/strict";
import test from "node:test";
import { Account, Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { Network, NoAnswer, StellarChain } from "../src/stellar.ts";

const CONTRACT = "CDVUWEBKIULQLNODOPOGWN3FWII6BXBA6M2I4LKEEZS4SSRB3BFSGIDO";

test("deals are recorded one at a time, and one failure does not stop the next", async () => {
  let running = 0, most = 0, sent = 0;
  const net = {
    passphrase: "test",
    invoke: async () => {
      const n = ++sent;
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
      if (n === 1) throw new Error("failed on Stellar");
      return { hash: "h", ledger: n, value: BigInt(n) };
    },
  } as unknown as Network;
  const chain = new StellarChain({ net, contractId: CONTRACT, payout: Keypair.random().publicKey(), payers: [Keypair.random(), Keypair.random()], line: Keypair.random() });
  const deal = { payoutId: 1n, amount: 1n, termsHash: new Uint8Array(32), refundAfter: 1 };
  const done = await Promise.allSettled([chain.open(deal), chain.open(deal), chain.open(deal)]);
  assert.deepEqual(done.map((d) => (d.status === "fulfilled" ? d.value.id : "failed")), ["failed", "2", "3"]);
  assert.equal(most, 1);
});

test("when the answer to a sent transaction is lost, the error carries its hash", async () => {
  const net = new Network({ rpcUrl: "https://localhost:1", passphrase: Networks.TESTNET }), who = Keypair.random();
  const make = async () => new TransactionBuilder(new Account(who.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET }).setTimeout(60).build();
  const server = net.server as unknown as Record<string, (hash?: string) => Promise<unknown>>;
  const lost = (e: unknown) => e instanceof NoAnswer && /^[0-9a-f]{64}$/.test(e.hash);
  server.sendTransaction = async () => { throw new Error("connection closed"); };
  await assert.rejects(net.submit("a", make), lost);
  server.sendTransaction = async () => ({ status: "PENDING" });
  server.pollTransaction = async () => { throw new Error("connection closed"); };
  await assert.rejects(net.submit("a", make), lost);
  server.pollTransaction = async () => ({ status: "NOT_FOUND" });
  await assert.rejects(net.submit("a", make), lost);
  server.sendTransaction = async () => ({ status: "ERROR" });
  await assert.rejects(net.submit("a", make), (e) => !(e instanceof NoAnswer)); // Stellar said no, so nothing is in doubt
});

test("a request that is never answered is asked again", { timeout: 8000 }, async (t) => {
  let asked = 0;
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  t.mock.method(globalThis, "fetch", (_: string, o: RequestInit) => ++asked === 1
    ? new Promise((_, no) => o.signal?.addEventListener("abort", () => no(o.signal!.reason)))
    : Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { entries: [], latestLedger: 1 } }), { headers: { "content-type": "application/json" } })));
  assert.equal(await new Network({ rpcUrl: "https://localhost:1", passphrase: "test", wait: 50 }).codeOf(CONTRACT), null);
  assert.equal(asked, 2);
});

test("a send that is never answered is looked up, not sent again", async () => {
  const net = new Network({ rpcUrl: "https://localhost:1", passphrase: Networks.TESTNET }), who = Keypair.random();
  const make = async () => new TransactionBuilder(new Account(who.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET }).setTimeout(60).build();
  const server = net.server as unknown as Record<string, (hash?: string) => Promise<unknown>>;
  let sent = 0;
  server.sendTransaction = async () => { sent += 1; throw new Error("timeout of 10000ms exceeded"); };
  server.pollTransaction = async () => ({ status: "SUCCESS", ledger: 7 });
  assert.equal((await net.submit("a", make)).done.status, "SUCCESS");
  assert.equal(sent, 1);
});
