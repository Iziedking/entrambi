import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { MessageSquareText } from "lucide-react";
import { checkPayment, createPayment, payStep, type Payment } from "../api.ts";
import { EASE } from "../app/state.ts";
import type { Loading } from "../Gate.tsx";
import { SiteFoot, SiteTop } from "../Site.tsx";
import { Abroad } from "./Abroad.tsx";
import { Check, Proof } from "./Check.tsx";
import { canUseOwnWallet, price, sayDay, tooOld, tripOf, usePayment, words } from "./state.ts";
import "./pay.css";

/** The same order, priced in either test money. */
const IN_USDC = new URLSearchParams(location.search).get("pay") === "usdc";
const ORDER = { for: "Running shoes, size 42", ...(IN_USDC ? { amount: 18, currency: "USDC" as const } : { amount: 27_000 }) };
const NUMBER = "1042", SAVED = IN_USDC ? "shop-payment-usdc" : "shop-payment", TRIES = 4, MOST_ALERTS = 4;
const STEPS = ["Alert", "Check", "Pay", "Attack", "Release"];
/** The order's state, in a shop's own words. */
const CHIP: Record<Payment["status"], [string, string]> = { waiting: ["Not paid", "bad"], locked: ["Payment locked", "held"], paid: ["Paid", "good"], returned: ["Money returned", "bad"], unknown: ["Cannot check now", ""] };
/** Loaded early, so the first real payment is quick. */
const device = () => import("./device.ts");

/** A demo shop that uses the public API like any other business would. The visitor plays both sides. */
export function Shop({ onLoading }: { onLoading(now: Loading): void }) {
  const [id, setId] = useState<string>(), [broken, setBroken] = useState<string | null>(null);
  const { payment, setPayment, problem, busy, run } = usePayment(id);
  const [alerts, setAlerts] = useState(0), [asked, setAsked] = useState(false), [fooled, setFooled] = useState(false), [stealing, setStealing] = useState(false), [abroad, setAbroad] = useState(false);

  const [slow, setSlow] = useState(false);
  const begin = useCallback(async () => {
    setBroken(null);
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), 12_000);
    try {
      const old = sessionStorage.getItem(SAVED), known = old ? await checkPayment(old).catch(() => null) : null;
      const p = known && !(known.status === "waiting" && tooOld(known)) ? known : await createPayment(ORDER);
      sessionStorage.setItem(SAVED, p.id);
      if (p.status !== "waiting" && p.status !== "unknown") { setAlerts(1); setAsked(true); }
      setPayment(p);
      setId(p.id);
      if (p.status === "waiting") void device().then((d) => d.prepare(p)).catch(() => {}); // tried again when the buyer pays
    } catch (e) { setBroken(words(e)); } finally { clearTimeout(timer); }
  }, [setPayment]);
  useEffect(() => { void begin(); }, [begin]);
  useEffect(() => {
    onLoading({
      progress: payment ? 2 : 0,
      words: broken ? <><p role="alert">{broken}</p><button type="button" className="button main" onClick={() => void begin()}>Try again</button></> : <p role="status">{slow ? "This is taking longer than usual. It can take a minute." : "Recording an order on Stellar."}</p>,
    });
  }, [payment, broken, slow, begin, onLoading]);

  const refused = payment?.transactions.filter((t) => t.result === "refused").length ?? 0;
  useEffect(() => { if (refused >= TRIES) setStealing(false); }, [refused]);
  // On a phone the newest attempt would land behind the buttons.
  const moves = payment?.transactions.length ?? 0, status = payment?.status;
  useEffect(() => { if (moves > 0) document.querySelector(status === "paid" ? ".order .check" : ".order-history li:last-child")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [moves, status]);
  if (!payment || !id) return null;

  const step = status === "paid" ? 5 : status === "locked" ? (refused >= TRIES ? 4 : 3) : asked ? 2 : alerts > 0 ? 1 : 0;
  const working = busy ?? (stealing ? `Our server is trying to take the money. ${refused} of ${TRIES} refused` : null);
  const send = () => setAlerts((n) => Math.min(MOST_ALERTS, n + 1));
  const lock = (own = false) => run(own ? "Follow the steps in your wallet, then wait for Stellar" : "Locking the money on Stellar", async () => (await device()).approve(payment, "lock", own ? "own" : "practice"));
  const release = () => run("Releasing the money", async () => (await device()).approve(payment, "release"));
  const steal = async () => { setStealing(true); if (!await run("Asking our server to steal the money", () => payStep<void>(id, { do: "steal" }).then(() => undefined))) setStealing(false); };
  const again = () => { sessionStorage.removeItem(SAVED); location.reload(); };

  const [who, say, actions]: [string, string, ReactNode] =
    step === 0 ? ["You are the customer", "Send the shop a fake payment alert, the way a scammer would.", <Main key="a" onClick={send}>Send a fake alert</Main>]
    : step === 1 && fooled ? ["You are the shop", "The shoes are gone and no money came. The alert was only a message.", <Main key="b" onClick={() => setAsked(true)}>Go back and check the payment</Main>]
    : step === 1 ? ["You are the shop", "The message says this order is paid. What do you do?", <><Main onClick={() => setAsked(true)}>Check the payment</Main><Other onClick={() => setFooled(true)}>Trust it and send the shoes</Other></>]
    : step === 2 && (abroad || tripOf(id)) ? ["You are the customer", "Pay once on another chain. Circle moves the USDC to Stellar, where it locks for the shop.", <Abroad key="x" payment={payment} run={run} back={() => setAbroad(false)} />]
    : step === 2 ? ["You are the customer", alerts > 1 ? "More alerts change nothing. Only a real payment does." : `The fake alert did not work. Now pay with test ${IN_USDC ? "USDC" : "money"}.`, <><Main onClick={() => void lock()}>Pay {price(payment)}</Main>{IN_USDC && <Other onClick={() => setAbroad(true)}>Pay from another chain</Other>}{canUseOwnWallet(payment) && <Other onClick={() => void lock(true)}>Use my Stellar wallet</Other>}{alerts < MOST_ALERTS && <Other onClick={send}>Send another fake alert</Other>}</>]
    : step === 3 ? ["You are Entrambi", "The money is in a public contract. See if our own server can take it.", <Main key="s" onClick={() => void steal()}>Run the attack</Main>]
    : step === 4 ? ["You are the customer", "All four attempts were refused. The courier is here and the shoes look right. Release the payment to receive them.", <Main key="r" onClick={() => void release()}>Release {price(payment)}</Main>]
    : ["Sale complete", "The shop was paid, and nobody had to trust a message.", <><a className="button main" href="/new">Create a payment link</a><Other onClick={again}>Start again</Other></>];
  const [state, tone] = !asked ? (fooled ? ["Sent, not paid", "bad"] : ["New", ""]) : CHIP[payment.status];

  return (
    <div className={`shop${alerts > 0 ? " begun" : ""}${asked || fooled ? " answered" : ""}`}>
      <SiteTop at="/shop" />
      <main className="shop-main">
        <header className="shop-head"><h1>Demo shop</h1><p>Send a fake payment alert for this order, then see what the shop finds when it checks.</p><nav className="shop-money" aria-label="Pay with">{[["/shop", "Test naira", !IN_USDC], ["/shop?pay=usdc", "Test USDC", IN_USDC]].map(([to, name, on]) => <a key={String(name)} href={String(to)} aria-current={on ? "true" : undefined}>{name}</a>)}</nav></header>
        <div className="shop-grid">
          <article className="order" aria-label={`Order ${NUMBER}`}>
            <div className="order-head"><h2>Order {NUMBER}</h2><p className={`order-state ${tone}`}>{state}</p></div>
            <div className="order-item"><Shoe /><p className="order-what">{payment.for}<small>Quantity 1</small></p><p className="order-sum">{price(payment)}</p></div>
            <dl className="order-facts"><div><dt>Customer</dt><dd>Example customer</dd></div><div><dt>Delivery</dt><dd>By courier, Lagos</dd></div><div><dt>Deliver by</dt><dd>{sayDay(payment.deliver_by)}</dd></div></dl>
            <div className="order-pair">
              <section className="message" aria-labelledby="says-message">
                <h3 id="says-message">Message to the shop</h3>
                <p className="alert-line" aria-hidden="true"><MessageSquareText />{price(payment)} received<span className="tag-fake">Fake{alerts > 1 && `, ${alerts} times`}</span></p>
                <div className="phone-alerts" aria-live="polite">
                  {alerts === 0 && <p className="no-alerts">No message yet</p>}
                  <AnimatePresence initial={false}>
                    {Array.from({ length: alerts }, (_, i) => (
                      <motion.article key={i} className="alert" initial={{ opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: EASE }}>
                        <p className="alert-head"><MessageSquareText aria-hidden="true" />Credit alert</p>
                        <p className="alert-sum">{price(payment)} received</p>
                        <p className="tag-fake">Fake, sent by you</p>
                      </motion.article>
                    )).reverse()}
                  </AnimatePresence>
                </div>
              </section>
              <section aria-labelledby="says-money">
                <h3 id="says-money">Payment on Stellar</h3>
                {asked ? <Check payment={payment} />
                  : fooled ? <div className="check gone" role="status"><div><p className="check-title">Shoes sent, nothing paid</p><p>The shop believed the message.</p></div></div>
                  : <div className="check blank"><div><p className="check-title">Not checked</p><p>The shop has not asked yet.</p></div></div>}
              </section>
            </div>
            {asked && moves > 0 && <section className="order-history" aria-labelledby="history"><h3 id="history">Payment history</h3><Proof payment={payment} /></section>}
          </article>
          <aside className="dock" aria-label="Demo guide">
            <ol aria-label="Steps">{STEPS.map((x, i) => <li key={x} className={i < step ? "done" : i === step ? "now" : ""} aria-current={i === step ? "step" : undefined}>{x}</li>)}</ol>
            <p className="dock-say" aria-live="polite"><strong>{who}</strong> <span>{say}</span></p>
            <div className="dock-actions">{working ? <p className="working" role="status">{working}</p> : actions}</div>
            {problem && <p className="problem" role="alert">{problem}</p>}
          </aside>
        </div>
      </main>
      <Plug payment={payment} />
      <SiteFoot />
    </div>
  );
}

const Shoe = () => <svg className="shoe" viewBox="0 0 96 72" aria-hidden="true"><path d="M10 46V22c5 4 11 4 16 1l7-6c6 9 15 16 27 18l17 4c7 2 11 5 11 11H10z" /><path className="sole" d="M8 50h82a8 8 0 0 1-8 8H15a7 7 0 0 1-7-7z" /><path className="lace" d="m35 24-6 6m13 0-6 6m13-1-5 6" /></svg>;
const Main = ({ onClick, children }: { onClick(): void; children: ReactNode }) => <button type="button" className="button main" onClick={onClick}>{children}</button>;
const Other = ({ onClick, children }: { onClick(): void; children: ReactNode }) => <button type="button" className="button" onClick={onClick}>{children}</button>;

/** What the shop's own system asks, with the newest real answer. */
function Plug({ payment }: { payment: Payment }) {
  const { status, safe_to_send, safe_to_hand_over, message } = payment;
  return (
    <section className="plug" id="api">
      <div><h2>What the shop's system sees</h2><p>This page uses the same public API as any other shop. It asks one question before the order leaves.</p><a className="button" href="/#developers">See both requests</a></div>
      <figure><figcaption>GET /v1/payments/{payment.id.slice(0, 6)}…</figcaption><pre tabIndex={0}><code>{JSON.stringify({ status, safe_to_send, safe_to_hand_over, message }, null, 2)}</code></pre></figure>
    </section>
  );
}
