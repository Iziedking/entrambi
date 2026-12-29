// Runs only in the buyer's browser. It signs one exact step at a time, with a
// practice key kept on this device or with the buyer's own wallet. Our server
// never sees a key.
import { approvalProblem, askProblem, signedProblem, type Ask, type Step } from "@entrambi/core/approve";
import { Network, TESTNET } from "@entrambi/core/stellar";
import { authorizeEntry, Keypair, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";
import type { ChainName } from "@entrambi/core/cctp";
import testnet from "../../../../deployments/testnet.json" with { type: "json" };
import { payStep, Problem, type Payment } from "../api.ts";
import { keepTrip, tripOf } from "./state.ts";

const KEY = "entrambi-practice-key", ABROAD_KEY = "entrambi-abroad-key", LOCKED = "entrambi-locked:";
/** An approval works for about five minutes, at five seconds a ledger. */
const LEDGERS = 60;
/** Stellar's public server, not ours. */
const net = new Network();

/** Whoever approves for the buyer. */
export interface Signer {
  address: string;
  signTx(tx: Transaction): Promise<string>;
  entry: Parameters<typeof authorizeEntry>[1];
}

/** The wallet for payments from another chain is its own, so only money that really came can be locked. */
function practice(name = KEY): Signer {
  const saved = localStorage.getItem(name), key = saved ? Keypair.fromSecret(saved) : Keypair.random();
  if (!saved) localStorage.setItem(name, key.secret());
  return { address: key.publicKey(), signTx: async (tx) => { tx.sign(key); return tx.toXDR(); }, entry: key };
}

/** A wallet setup may only add the test money that the page shows, and receive it. */
function setupProblem(tx: Transaction, mine: string, usdc: boolean, empty: boolean): boolean {
  const [trust, gift] = tx.operations;
  if (tx.source !== mine || tx.operations.length !== (empty ? 1 : 2) || trust?.type !== "changeTrust" || trust.source !== undefined || !("code" in trust.line)) return true;
  if ((trust.line.code === testnet.usdc.code && trust.line.issuer === testnet.usdc.issuer) !== usdc) return true;
  if (empty) return false;
  return (gift?.type !== "payment" && gift?.type !== "pathPaymentStrictReceive") || gift.destination !== mine || gift.source === undefined || gift.source === mine;
}

const ready = new Map<string, Promise<void>>();
/** Fills the buyer's wallet with test money and names it as the buyer. Safe to call early. */
export function prepare({ id, currency }: Payment, who = practice(), empty = false): Promise<void> {
  const wallet = who.address, name = `${id} ${wallet}`;
  const under = ready.get(name) ?? (async () => {
    const { tx } = await payStep<{ tx: string | null }>(id, { do: "wallet", wallet, empty });
    if (!tx) return;
    const setup = TransactionBuilder.fromXDR(tx, TESTNET.passphrase) as Transaction;
    if (setupProblem(setup, wallet, currency === "USDC", empty)) throw new Problem("We refused our server's request, because it was not a wallet setup.");
    await payStep(id, { do: "wallet-ready", wallet, tx: await who.signTx(setup) });
  })();
  ready.set(name, under);
  under.catch(() => ready.delete(name));
  return under;
}

const same = ({ step: _, ...deal }: Ask) => JSON.stringify(deal);
const own = async () => (await import("./wallet.ts")).ownWallet();

/** The wallet that locked is the one that can release. */
async function releaser(id: string): Promise<Signer> {
  const { wallet } = JSON.parse(localStorage.getItem(LOCKED + id) ?? "{}") as Partial<Ask>, here = practice();
  if (wallet === here.address) return here;
  const abroad = practice(ABROAD_KEY);
  if (wallet === abroad.address) return abroad;
  const theirs = await own();
  if (theirs.address !== wallet) throw new Problem("Choose the account that locked this money in your wallet, then try again.");
  return theirs;
}

/** Locks or releases. The device rebuilds the approval from what the page shows, and refuses any difference. */
export async function approve(shown: Payment, step: Step, by: "practice" | "own" | "abroad" = "practice"): Promise<Payment> {
  const who = step === "release" ? await releaser(shown.id) : by === "own" ? await own() : practice(by === "abroad" ? ABROAD_KEY : KEY), wallet = who.address;
  if (step === "lock") await prepare(shown, who, by === "abroad");
  const got = await payStep<{ ask: Ask; entry: string }>(shown.id, { do: "ask", step, wallet }), { ask } = got;
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(got.entry, "base64"), { terms } = ask;
  const onPage = terms.item === shown.for && terms.quantity * terms.unitPrice === shown.amount && terms.deliverBy === shown.deliver_by && ask.payout === shown.pay_to;
  const wrong = (onPage ? null : "it is not the payment on this page")
    ?? askProblem(ask, { step, passphrase: TESTNET.passphrase, wallet, code: await net.codeOf(ask.contractId), published: testnet.wasmHash, currency: shown.currency, usdc: testnet.usdc.contractId })
    ?? approvalProblem(entry, ask)
    ?? (step === "release" && localStorage.getItem(LOCKED + shown.id) !== same(ask) ? "it is not the payment this device locked" : null);
  if (wrong) throw new Problem(`We refused our server's request: ${wrong}. Nothing was approved.`);
  const last = (await net.server.getLatestLedger()).sequence + LEDGERS, signed = await authorizeEntry(entry, who.entry, last, TESTNET.passphrase);
  const bad = signedProblem(signed, ask, last);
  if (bad) throw new Problem(`We did not send the approval: ${bad}. No money moved.`);
  // Kept first, because Stellar may lock the money even if our server's answer is lost.
  if (step === "lock") localStorage.setItem(LOCKED + shown.id, same(ask));
  return payStep<Payment>(shown.id, { do: "approve", step, wallet, entry: signed.toXdr("base64") });
}

/**
 * One payment on another chain. The USDC can only arrive at this browser's
 * Stellar wallet, and it locks for the seller as soon as it is there.
 */
export async function payFromAbroad(shown: Payment, from: ChainName | "practice", tell: (now: string) => void): Promise<Payment> {
  const { id } = shown, who = practice(ABROAD_KEY), wallet = who.address;
  await prepare(shown, who, true);
  if (!tripOf(id)) {
    if (from === "practice") keepTrip(id, await payStep(id, { do: "pay-abroad", wallet }));
    else {
      const { payFrom } = await import("./abroad.ts");
      await payFrom(from, shown.amount, wallet, (hash) => keepTrip(id, { chain: from, hash })).catch((e: unknown) => { if (e instanceof Problem) keepTrip(id, null); throw e; });
    }
  }
  tell("Circle is moving the USDC to Stellar");
  const { chain, hash } = tripOf(id)!;
  for (let i = 0; !(await payStep<{ arrived: boolean }>(id, { do: "arrive", wallet, chain, hash })).arrived; i++) {
    if (i > 400) throw new Problem("The USDC is still on its way. Leave this page open or come back later, then finish the payment.");
    await new Promise((r) => setTimeout(r, 1500));
  }
  tell("The USDC is on Stellar. Locking it for the seller");
  const locked = await approve(shown, "lock", "abroad");
  keepTrip(id, null);
  return locked;
}
