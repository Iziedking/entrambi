// What the trader's fingerprint approves. The page rebuilds the approval from the
// terms, refuses any difference, and shows those same terms before the finger.
// So the deal on the screen is the deal that is signed.
import { Address, xdr } from "@stellar/stellar-sdk";
import { amountOf, termsHash, type Terms } from "./deal.ts";
import { readBack } from "./speech.ts";
import { refundAfter, sayWhen } from "./status.ts";
import { lockArgs, tagged, V } from "./stellar.ts";

export type Step = "lock" | "release";

/** Everything needed to rebuild the approval. Plain JSON, so the server can send it to the page. */
export interface Ask {
  step: Step;
  passphrase: string;
  contractId: string;
  token: string;
  /** The trader's fingerprint wallet. */
  wallet: string;
  id: string;
  payout: string;
  payoutId: string;
  refundAfter: number;
  terms: Terms;
  /** 32 bytes as hex. */
  salt: string;
}

interface Call { contract: string; fn: string; args: xdr.ScVal[]; inside: Call[] }

const bytes = (hex: string) => {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("salt must be 32 bytes");
  return Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));
};

/** The one call that this step allows, with the token transfer that a lock makes. */
export function callFor(a: Ask): Call {
  if (a.step === "release") {
    return { contract: a.contractId, fn: "release", args: [V.u64(a.id), V.addr(tagged(a.payout, a.payoutId))], inside: [] };
  }
  const amount = amountOf(a.terms);
  return {
    contract: a.contractId, fn: "lock",
    args: lockArgs({
      id: a.id, buyer: a.wallet, payout: a.payout, payoutId: a.payoutId, amount, refundAfter: a.refundAfter,
      termsHash: termsHash({ passphrase: a.passphrase, contractId: a.contractId, terms: a.terms, salt: bytes(a.salt) }),
    }),
    inside: [{ contract: a.token, fn: "transfer", args: [V.addr(a.wallet), V.addr(a.contractId), V.i128(amount)], inside: [] }],
  };
}

function sameCall(got: xdr.SorobanAuthorizedInvocation, want: Call): boolean {
  if (got.function.type !== "sorobanAuthorizedFunctionTypeContractFn") return false;
  const { contractAddress, functionName, args } = got.function.contractFn;
  return Address.fromScAddress(contractAddress).toString() === want.contract
    && String(functionName) === want.fn
    && args.length === want.args.length && args.every((v, i) => v.toXdr("base64") === want.args[i]!.toXdr("base64"))
    && got.subInvocations.length === want.inside.length && got.subInvocations.every((s, i) => sameCall(s, want.inside[i]!));
}

/** Why this approval must not be signed or sent, or null if it is exactly the step in `ask`. */
export function approvalProblem(entry: xdr.SorobanAuthorizationEntry, ask: Ask): string | null {
  const { credentials } = entry;
  if (credentials.type !== "sorobanCredentialsAddress" && credentials.type !== "sorobanCredentialsAddressV2") return "it is not an approval by one wallet";
  if (Address.fromScAddress(credentials.value.address).toString() !== ask.wallet) return "it is for another wallet";
  if (!sameCall(entry.rootInvocation, callFor(ask))) return "it is not the deal you agreed";
  return null;
}

/** What this device knows for itself, without asking our server. */
export interface Known {
  step: Step;
  passphrase: string;
  wallet: string;
  /** The code that the contract runs, read from Stellar by the page. */
  code: string | null;
  /** The code we published. */
  published: string;
  /** The money that the page shows. */
  currency: "NGN" | "USDC";
  /** The token contract of USDC. */
  usdc: string;
}

/** Why the request itself must be refused, even when the approval matches it, or null if it is fine. */
export function askProblem(ask: Ask, known: Known): string | null {
  if (ask.step !== known.step || ask.passphrase !== known.passphrase) return "it is for another step";
  if (ask.wallet !== known.wallet) return "it is for another wallet";
  if (known.code !== known.published) return "the contract does not run the code we published";
  // A price of 45,000 naira must never become 45,000 USDC.
  if ((ask.token === known.usdc) !== (known.currency === "USDC")) return "it moves another kind of money";
  if (ask.refundAfter !== refundAfter(ask.terms.deliverBy)) return "the refund date does not fit the delivery date";
  return null;
}

/** Why a signed approval must not leave this device. `last` is the last ledger we allow. */
export function signedProblem(entry: xdr.SorobanAuthorizationEntry, ask: Ask, last: number): string | null {
  const { credentials } = entry, wrong = approvalProblem(entry, ask);
  if (wrong || (credentials.type !== "sorobanCredentialsAddress" && credentials.type !== "sorobanCredentialsAddressV2")) return wrong ?? "it is not an approval by one wallet";
  return credentials.value.signatureExpirationLedger === last ? null : "it lasts for a different time";
}

/** What the trader reads before the finger. It comes from the approval's own values and nowhere else. */
export const readAsk = (ask: Ask): string =>
  readBack(ask.terms) + (ask.step === "lock" ? ` If you do not release it, the money can come back to you ${sayWhen(ask.refundAfter)}.` : "");

/** How many calls one approval covers. The wallet needs one rule for each. */
export const callCount = (i: xdr.SorobanAuthorizedInvocation): number => 1 + i.subInvocations.reduce((n, s) => n + callCount(s), 0);
