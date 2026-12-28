// Runs only in the buyer's browser. It makes a practice key, keeps it on this
// device, and signs one exact step at a time. Our server never sees the key.
import { approvalProblem, askProblem, signedProblem, type Ask, type Step } from "@entrambi/core/approve";
import { Network, TESTNET } from "@entrambi/core/stellar";
import { authorizeEntry, Keypair, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";
import testnet from "../../../../deployments/testnet.json" with { type: "json" };
import { payStep, Problem, type Payment } from "../api.ts";

const KEY = "entrambi-practice-key", LOCKED = "entrambi-locked:";
/** An approval works for about five minutes, at five seconds a ledger. */
const LEDGERS = 60;
/** Stellar's public server, not ours. */
const net = new Network();

function key(): Keypair {
  const saved = localStorage.getItem(KEY);
  if (saved) return Keypair.fromSecret(saved);
  const made = Keypair.random();
  localStorage.setItem(KEY, made.secret());
  return made;
}

/** A wallet setup may only add the test money and receive it. */
function setupProblem(tx: Transaction, mine: string): boolean {
  const [trust, gift] = tx.operations;
  return tx.source !== mine || tx.operations.length !== 2 || trust?.type !== "changeTrust" || trust.source !== undefined
    || gift?.type !== "payment" || gift.destination !== mine || gift.source === undefined || gift.source === mine;
}

const ready = new Map<string, Promise<void>>();
/** Makes this device's practice wallet, fills it with test money and names it as the buyer. Safe to call early. */
export function prepare(id: string): Promise<void> {
  const under = ready.get(id) ?? (async () => {
    const mine = key(), wallet = mine.publicKey(), { tx } = await payStep<{ tx: string | null }>(id, { do: "wallet", wallet });
    if (!tx) return;
    const setup = TransactionBuilder.fromXDR(tx, TESTNET.passphrase) as Transaction;
    if (setupProblem(setup, wallet)) throw new Problem("We refused our server's request, because it was not a wallet setup.");
    setup.sign(mine);
    await payStep(id, { do: "wallet-ready", wallet, tx: setup.toXDR() });
  })();
  ready.set(id, under);
  under.catch(() => ready.delete(id));
  return under;
}

const same = ({ step: _, ...deal }: Ask) => JSON.stringify(deal);

/** Locks or releases. The device rebuilds the approval from what the page shows, and refuses any difference. */
export async function approve(shown: Payment, step: Step): Promise<Payment> {
  if (step === "lock") await prepare(shown.id);
  const mine = key(), wallet = mine.publicKey();
  const got = await payStep<{ ask: Ask; entry: string }>(shown.id, { do: "ask", step, wallet }), { ask } = got;
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(got.entry, "base64"), { terms } = ask;
  const onPage = terms.item === shown.for && terms.quantity * terms.unitPrice === shown.amount && terms.deliverBy === shown.deliver_by;
  const wrong = (onPage ? null : "it is not the payment on this page")
    ?? askProblem(ask, { step, passphrase: TESTNET.passphrase, wallet, code: await net.codeOf(ask.contractId), published: testnet.wasmHash })
    ?? approvalProblem(entry, ask)
    ?? (step === "release" && localStorage.getItem(LOCKED + shown.id) !== same(ask) ? "it is not the payment this device locked" : null);
  if (wrong) throw new Problem(`We refused our server's request: ${wrong}. Nothing was approved.`);
  const last = (await net.server.getLatestLedger()).sequence + LEDGERS, signed = await authorizeEntry(entry, mine, last, TESTNET.passphrase);
  const bad = signedProblem(signed, ask, last);
  if (bad) throw new Problem(`We did not send the approval: ${bad}. No money moved.`);
  // Kept first, because Stellar may lock the money even if our server's answer is lost.
  if (step === "lock") localStorage.setItem(LOCKED + shown.id, same(ask));
  return payStep<Payment>(shown.id, { do: "approve", step, wallet, entry: signed.toXdr("base64") });
}
