import { useState } from "react";
import { Copy, Share2 } from "lucide-react";
import { SiteFoot, SiteTop } from "../Site.tsx";
import { payStep, type Payment } from "../api.ts";
import { Check, Proof } from "./Check.tsx";
import { isMine, lastDay, lockedHere, naira, sayDay, tooOld, usePayment } from "./state.ts";
import "./pay.css";

const device = () => import("./device.ts");

/** One payment. The seller sees the answer, and the buyer locks and releases. */
export function Pay({ id }: { id: string }) {
  const { payment, problem, busy, run } = usePayment(id);
  if (!payment) {
    return <div className="split"><SiteTop at="/pay" /><main className="pay-none"><h1>{problem ? "We cannot open this payment" : "Asking Stellar"}</h1>{problem && <><p role="alert">{problem}</p><a className="button main" href="/new">Create a payment link</a></>}</main></div>;
  }
  return (
    <div className={`split pay-${payment.status}`}>
      <SiteTop at="/pay" />
      <main>
        <section className="split-say"><Check payment={payment} buyer={!isMine(id)} />{!isMine(id) && <p className="pay-seller"><strong>Are you the seller?</strong> Only trust a link you made yourself.</p>}<p className="fine">Read from Stellar every few seconds while this page is open.</p></section>
        <section className="split-do" aria-label="Payment">
          <div className="pay-what"><h1>{payment.for}</h1><p className="order-sum">{naira(payment.amount)}</p><p>Deliver by {sayDay(payment.deliver_by)}</p></div>
          {isMine(id) ? <Seller payment={payment} /> : <Buyer payment={payment} busy={busy} run={run} />}
          {problem && <p className="problem" role="alert">{problem}</p>}
          <Proof payment={payment} />
          <a className="pay-source" href={`https://stellar.expert/explorer/testnet/contract/${payment.contract}`} target="_blank" rel="noreferrer">Deal {payment.deal} in the public contract</a>
        </section>
      </main>
      <SiteFoot />
    </div>
  );
}

function Seller({ payment }: { payment: Payment }) {
  const [copied, setCopied] = useState(false), link = `${location.origin}/pay/${payment.id}`;
  if (payment.status !== "waiting") return null;
  if (tooOld(payment)) return <div className="pay-act"><p>This request is too old to pay. Create a new one for your buyer.</p><a className="button main" href="/new">Create a payment link</a></div>;
  return (
    <div className="pay-share">
      <label htmlFor="link">Send this link to your buyer</label>
      <input id="link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      <div className="pay-buttons">
        <button type="button" className="button main" onClick={() => { void navigator.clipboard.writeText(link).then(() => setCopied(true), () => document.querySelector<HTMLInputElement>("#link")?.focus()); }}><Copy aria-hidden="true" />{copied ? "Copied" : "Copy link"}</button>
        {"share" in navigator && <button type="button" className="button" onClick={() => { navigator.share({ title: payment.for, url: link }).catch(() => {}); }}><Share2 aria-hidden="true" />Share</button>}
      </div>
      <p className="fine">To play the buyer yourself, open the link in a private window or on your phone.</p>
    </div>
  );
}

function Buyer({ payment, busy, run }: { payment: Payment; busy: string | null } & Pick<ReturnType<typeof usePayment>, "run">) {
  const [sure, setSure] = useState(false), { id, status } = payment, late = Date.now() >= Date.parse(payment.refund_after);
  if (busy) return <p className="working" role="status">{busy}</p>;
  if (status === "waiting" && tooOld(payment)) return <p>This request is too old. Ask the seller for a new link.</p>;
  if (status === "waiting") {
    return (
      <div className="pay-act">
        <p>Your money goes into a public contract, not to the seller. Look at the goods when they arrive. Release the money, then take them. If you do not, you can take it back after {lastDay(payment)}.</p>
        <button type="button" className="button main" onClick={() => void run("Locking the money on Stellar. This takes about 20 seconds", async () => (await device()).approve(payment, "lock"))}>Lock {naira(payment.amount)}</button>
        <p className="fine">We give you a practice wallet with test money. Its key is made on this device and stays here.</p>
      </div>
    );
  }
  if (status !== "locked") return null;
  if (late) return <div className="pay-act"><p>The deadline has passed, so the money can go back to the buyer.</p><button type="button" className="button main" onClick={() => void run("Returning the money", () => payStep<Payment>(id, { do: "refund" }))}>Return {naira(payment.amount)}</button></div>;
  if (!lockedHere(id)) return <p>Only the buyer's own device can release this money.</p>;
  return sure ? (
    <div className="pay-act">
      <p>Release {naira(payment.amount)} to the seller, then take the goods. This cannot be undone.</p>
      <div className="pay-buttons"><button type="button" className="button main" onClick={() => void run("Releasing the money", async () => (await device()).approve(payment, "release"))}>Release the money</button><button type="button" className="button" onClick={() => setSure(false)}>Not yet</button></div>
    </div>
  ) : (
    <div className="pay-act"><p>Look at the goods before you take them. The seller hands them over when this page says paid.</p><button type="button" className="button main" onClick={() => setSure(true)}>I have seen the goods</button></div>
  );
}
