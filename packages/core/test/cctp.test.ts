import assert from "node:assert/strict";
import test from "node:test";
import { StrKey } from "@stellar/stellar-sdk";
import { allowCall, burnCall, burnOf, CHAINS, FORWARDER, hookFor, isChain, MESSENGER, readMessage, signedBurn } from "../src/cctp.ts";

const WALLET = "GB4NOSS3FZQECFWQKROWLQEVVQRCUA3L2T6GCUKMKE72VBZSPEHWWLX6";
const words = (data: string) => data.slice(10).match(/.{64}/g)!;

test("a payment on another chain names our price, Circle's contract and one Stellar wallet", () => {
  const forwarder = Buffer.from(StrKey.decodeContract(FORWARDER)).toString("hex"), { to, data } = burnCall(CHAINS.base, 18, WALLET), w = words(data);
  assert.deepEqual([to, data.slice(0, 10)], [MESSENGER, "0x779b432d"]);
  assert.deepEqual([w[0], w[1], w[5], w[6]].map((x) => Number(`0x${x}`)), [18_018_000, 27, 18_000, 1000]);
  assert.deepEqual([w[2], w[4]], [forwarder, forwarder]); // both, or the money is stuck
  assert.equal(`0x${w[3]!.slice(24)}`, CHAINS.base.usdc.toLowerCase());
  assert.deepEqual([Number(`0x${w[7]}`), Number(`0x${w[8]}`)], [256, 88]);
  const hook = Buffer.from(w.slice(9).join(""), "hex");
  assert.deepEqual([hook.length, hook.readUInt32BE(24), hook.readUInt32BE(28), hook.subarray(32, 88).toString()], [96, 0, 56, WALLET]);
  assert.ok(hook.subarray(0, 24).every((b) => b === 0));
  assert.throws(() => hookFor("GABC"));
  const allow = allowCall(CHAINS.arc, 18_000_000n);
  assert.deepEqual([allow.to, allow.data.slice(0, 10), Number(`0x${words(allow.data)[1]}`)], [CHAINS.arc.usdc, "0x095ea7b3", 18_000_000]);
  assert.equal(`0x${words(allow.data)[0]!.slice(24)}`, MESSENGER.toLowerCase());
});

test("a fee is added only where Circle takes one", () => {
  assert.deepEqual(burnOf(CHAINS.arc, 18), { units: 18_000_000n, maxFee: 0n });
  assert.deepEqual(burnOf(CHAINS.ethereum, 18), { units: 18_018_000n, maxFee: 18_000n });
  assert.deepEqual(["arc", "solana", "toString", 5].map(isChain), [true, false, false, false]);
});

test("Circle's signature is waited for", async () => {
  const asked: string[] = [], says = (status: number, value: unknown) => (async (url: string) => { asked.push(url); return Response.json(value, { status }); }) as unknown as typeof fetch;
  assert.equal(await signedBurn(26, "0xab", says(404, {})), null);
  assert.equal(await signedBurn(26, "0xab", says(200, { messages: [{ status: "pending_confirmations", message: "0x", attestation: "PENDING" }] })), null);
  assert.equal((await signedBurn(26, "0xab", says(200, { messages: [{ status: "complete", message: "0x01", attestation: "0x02" }] })))?.message, "0x01");
  await assert.rejects(signedBurn(26, "0xab", says(500, {})), /500/);
  assert.match(asked[0]!, /messages\/26\?transactionHash=0xab$/);
});

/** Signed by Circle for a payment of 18 test USDC from Arc. */
const REAL = "0x000000010000001a0000001bd4bf4aaf93780d0fec68f8ee02e24e70fcdcf57490905dbe4e2b65210f90a9ff0000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b83de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e000003e8000007d00000000100000000000000000000000036000000000000000000000000000000000000003de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e000000000000000000000000000000000000000000000000000000000112a8800000000000000000000000004dc0c3c31140c6895d5fbdfd846ee901f9182bc100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000384742344e4f535333465a5145434657514b524f574c514556565152435541334c3254364743554b4d4b45373256425a5350454857574c5836";

test("a real message from Circle is read correctly, and a changed one is not", () => {
  /** The message with `value` written over byte `at`. */
  const put = (at: number, value: string) => REAL.slice(0, 2 + at * 2) + value + REAL.slice(2 + at * 2 + value.length), n = (x: number) => x.toString(16).padStart(64, "0");
  assert.deepEqual(readMessage(REAL), { from: 26, wallet: WALLET, units: 18_000_000n });
  assert.equal(readMessage(put(148 + 164, n(18_000)))!.units, 17_982_000n); // Circle's fee is taken off
  assert.equal(readMessage(put(8, "00000006")), null); // for another network
  assert.equal(readMessage(put(148 + 36, n(1))), null); // for another receiver
  for (const bad of ["", "0x", "0xzz", REAL.slice(0, 700), REAL.slice(0, -40)]) assert.equal(readMessage(bad), null);
});
