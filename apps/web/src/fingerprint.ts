// Runs only in the trader's browser. The device keeps the key: our server gets
// a signed approval for one exact step, never the key itself.
import { approvalProblem, askProblem, callCount, readAsk, signedProblem, type Ask, type Step } from "@entrambi/core/approve";
import { Network, TESTNET } from "@entrambi/core/stellar";
import { xdr } from "@stellar/stellar-sdk";
import { LocalStorageAdapter, SmartAccountKit } from "smart-account-kit";
import testnet from "../../../deployments/testnet.json" with { type: "json" };
import { fingerprint, Problem } from "./api.ts";

// Published testnet values from stellar/smart-account-kit, demo/.env.example.
const WALLET_CODE = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";
const SAVED = "fingerprint";
/** An approval works for about five minutes, at five seconds a ledger. */
const LEDGERS = 60;
/** Stellar's public server, not ours. */
const net = new Network();

interface Saved { visit: string; credentialId: string; contractId: string; locked?: string }
const saved = (visit: string): Saved | null => {
  const s = JSON.parse(sessionStorage.getItem(SAVED) ?? "null") as Saved | null;
  return s?.visit === visit ? s : null;
};

/** Only the public half and the wallet's address. The key itself never leaves the device's own store. */
const storage = new LocalStorageAdapter("entrambi-test");
const kit = new SmartAccountKit({
  rpcUrl: TESTNET.rpcUrl, networkPassphrase: TESTNET.passphrase, accountWasmHash: WALLET_CODE, webauthnVerifierAddress: VERIFIER,
  storage, indexerUrl: false, horizonUrl: false, rpName: "Entrambi test",
});

/** The first finger press. Makes a key on this device and a wallet that only it can use. */
export async function makeWallet(visit: string): Promise<void> {
  if (saved(visit)) return;
  const made = await kit.createWallet("Entrambi test", "Trader, test money");
  if (!made.relayerPayload) throw new Error("no request for the wallet");
  const { wallet, hash, ledger } = await fingerprint<{ wallet: string; hash: string; ledger: number }>(visit, { do: "wallet", ...made.relayerPayload });
  if (wallet !== made.contractId) throw new Problem("The wallet on Stellar is not the one this device made. Nothing was locked.");
  // Where the wallet was made. The kit checks this on Stellar itself before it trusts the wallet.
  await storage.update(made.credentialId, { contractId: wallet, birthWasmHash: WALLET_CODE, creationTransactionHash: hash, creationLedger: ledger });
  sessionStorage.setItem(SAVED, JSON.stringify({ visit, credentialId: made.credentialId, contractId: wallet } satisfies Saved));
}

/** Everything about a deal except the step, to tell whether a release is for the deal this device locked. */
const same = ({ step: _, ...deal }: Ask) => JSON.stringify(deal);

export interface Ready { step: Step; ask: Ask; words: string; entry: xdr.SorobanAuthorizationEntry }

/** Gets the approval and checks it against the deal, before any finger is asked for. */
export async function prepare(visit: string, step: Step, code = ""): Promise<Ready> {
  const mine = saved(visit);
  if (!mine) throw new Problem("This device has no fingerprint wallet for this demo.");
  const got = await fingerprint<{ ask: Ask; entry: string }>(visit, { do: "ask", step, code });
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(got.entry, "base64"), ask = got.ask;
  const known = { step, passphrase: TESTNET.passphrase, wallet: mine.contractId, code: await net.codeOf(ask.contractId), published: testnet.wasmHash, currency: "NGN", usdc: testnet.usdc.contractId } as const;
  const wrong = askProblem(ask, known) ?? approvalProblem(entry, ask) ?? (step === "release" && mine.locked !== same(ask) ? "it is not the deal this device locked" : null);
  if (wrong) throw new Problem(`We refused our server's request: ${wrong}. Nothing was approved.`);
  // A public server can be a few seconds behind, so a new wallet is looked up more than once.
  for (let i = 0; !kit.isConnected; i++) {
    try { await kit.connectWallet({ credentialId: mine.credentialId, contractId: mine.contractId }); } catch (e) {
      if (i >= 3 || wasCancelled(e)) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return { step, ask, words: readAsk(ask), entry };
}

/** The second finger press. Approves exactly this step. */
export async function approve(visit: string, { step, ask, entry }: Ready): Promise<void> {
  // Our own time limit. Without it, the kit would keep any limit that our server had set.
  const expiration = (await net.server.getLatestLedger()).sequence + LEDGERS;
  const signed = await kit.signAuthEntry(entry.toXdr("base64"), { expiration, contextRuleIds: Array<number>(callCount(entry.rootInvocation)).fill(0) });
  const wrong = signedProblem(xdr.SorobanAuthorizationEntry.fromXdr(signed, "base64"), ask, expiration);
  if (wrong) throw new Problem(`We did not send the approval: ${wrong}. No money moved.`);
  // Kept first, because Stellar may lock the money even if our server's answer is lost.
  if (step === "lock") sessionStorage.setItem(SAVED, JSON.stringify({ ...saved(visit)!, locked: same(ask) } satisfies Saved));
  await fingerprint(visit, { do: "approve", step, entry: signed });
}

/** A person can always say no to the prompt. That is not a fault. */
export const wasCancelled = (e: unknown): boolean => {
  for (let x = e as { name?: string; cause?: unknown } | undefined; x; x = x.cause as typeof x) if (x.name === "NotAllowedError" || x.name === "AbortError") return true;
  return false;
};
