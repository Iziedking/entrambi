// Real attempts by our own server to take locked money. Each one is sent to
// Stellar with our server's key, and each one must fail.
import type { xdr } from "@stellar/stellar-sdk";
import { V } from "@entrambi/core/stellar";
import { attack } from "@entrambi/testnet";
import type { Ground } from "./ground.ts";

export interface Target {
  dealId: string;
  /** What this kind of sale calls the person who pays. */
  buyer: "trader" | "buyer";
  release: xdr.ScVal[];
  lock(buyer: string, payout: string): xdr.ScVal[];
  record(what: string, hash: string, why: string): void;
}

export async function steal({ chain, net, line, wasmHash }: Pick<Ground, "chain" | "net" | "line" | "wasmHash">, t: Target): Promise<void> {
  const us = line.publicKey(), reasons: Record<string, string> = {
    "auth error": `Only the ${t.buyer} can approve this`,
    "contract error 4": "The money is already locked, so this cannot change",
    "contract error 11": "The deadline has not passed",
  };
  const tries: [string, string, xdr.ScVal[]][] = [
    ["Our server tries to release the money itself", "release", t.release],
    ["Our server tries to refund before the deadline", "refund", [V.u64(t.dealId)]],
    [`Our server tries to name another ${t.buyer}`, "name_buyer", [V.u64(t.dealId), V.addr(us)]],
    ["Our server tries to swap in its own payout account", "lock", t.lock(us, us)],
  ];
  for (const [what, fn, args] of tries) {
    const r = await attack(net, { contractId: chain.contractId, wasmHash, dealId: t.dealId, fn, args, attacker: line });
    if (!r.failed) throw new Error(`an attack was not refused: ${fn}`);
    t.record(what, r.hash, reasons[r.why] ?? r.why);
  }
}
