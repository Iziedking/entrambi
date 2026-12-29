import { useState } from "react";
import { CHAINS, type ChainName } from "@entrambi/core/cctp";
import type { Payment } from "../api.ts";
import { price, tripOf, type usePayment } from "./state.ts";

const device = () => import("./device.ts");

/** Pays from another chain. The USDC settles on Stellar and locks there, so the seller sees the same answer. */
export function Abroad({ payment, run, back }: { payment: Payment; back(): void } & Pick<ReturnType<typeof usePayment>, "run">) {
  const [chain, setChain] = useState<ChainName>("arc"), trip = tripOf(payment.id);
  const go = (from: ChainName | "practice") => void run(from === "practice" ? "The practice wallet is paying on Arc" : "Follow the steps in your wallet", async (tell) => (await device()).payFromAbroad(payment, from, tell));
  if (trip) return <button type="button" className="button main" onClick={() => go("practice")}>Finish the payment from {CHAINS[trip.chain].name}</button>;
  return (
    <div className="abroad">
      <button type="button" className="button main" onClick={() => go("practice")}>Pay from the practice wallet on Arc</button>
      <div className="abroad-own">
        <label htmlFor="chain">Or from your own wallet on</label>
        <select id="chain" value={chain} onChange={(e) => setChain(e.target.value as ChainName)}>{Object.entries(CHAINS).map(([id, { name }]) => <option key={id} value={id}>{name} testnet</option>)}</select>
        <button type="button" className="button" onClick={() => go(chain)}>Pay {price(payment)}</button>
      </div>
      <button type="button" className="button plain" onClick={back}>Back</button>
    </div>
  );
}
