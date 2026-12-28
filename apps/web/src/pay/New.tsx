import { useState, type FormEvent } from "react";
import { createPayment } from "../api.ts";
import { SiteFoot, SiteTop } from "../Site.tsx";
import { keepAsMine, words } from "./state.ts";
import "./pay.css";

const day = (ahead: number) => new Date(Date.now() + 3600_000 + ahead * 86400_000).toISOString().slice(0, 10);

/** The seller asks for a payment and gets a link to share. */
export function New() {
  const [what, setWhat] = useState(""), [amount, setAmount] = useState(""), [by, setBy] = useState(day(7)), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const sum = Number(amount.replace(/\D/g, "")), ok = what.trim() !== "" && sum > 0;
  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return setProblem("Say what you are selling and the price.");
    setBusy(true);
    setProblem(null);
    try {
      const p = await createPayment({ amount: sum, for: what, deliver_by: by });
      keepAsMine(p.id);
      location.assign(`/pay/${p.id}`);
    } catch (x) { setProblem(words(x)); setBusy(false); }
  };
  return (
    <div className="split">
      <SiteTop at="/new" />
      <main>
        <section className="split-say">
          <h1>Create a payment link</h1>
          <p>Send it to your buyer. When they pay, the money locks on Stellar, and your page tells you that it is safe to send the goods.</p>
        </section>
        <form className="split-do" onSubmit={make} noValidate>
          <div className="field"><label htmlFor="what">What are you selling?</label><input id="what" value={what} maxLength={80} autoComplete="off" onChange={(e) => setWhat(e.target.value)} /></div>
          <div className="field"><label htmlFor="amount">Price in naira</label><div className="money-in"><span aria-hidden="true">₦</span><input id="amount" inputMode="numeric" value={sum ? sum.toLocaleString("en") : ""} maxLength={12} autoComplete="off" onChange={(e) => setAmount(e.target.value)} /></div></div>
          <div className="field"><label htmlFor="by">Deliver by</label><input id="by" type="date" value={by} min={day(0)} max={day(27)} onChange={(e) => setBy(e.target.value)} /></div>
          {problem && <p className="problem" role="alert">{problem}</p>}
          <button type="submit" className="button main" disabled={busy}>{busy ? "Recording it on Stellar" : "Create the link"}</button>
          <p className="fine">Anyone with the link can read these details. Do not write a name or phone number.</p>
        </form>
      </main>
      <SiteFoot />
    </div>
  );
}
