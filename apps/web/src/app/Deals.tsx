import { useEffect, useRef, useState, type CSSProperties } from "react";
import { motion } from "motion/react";
import { ArrowRight, Check, ChevronRight, ExternalLink, PackageCheck, ShieldCheck, X } from "lucide-react";
import { find, Problem, say, type Terms, type View } from "../api.ts";
import type { Ready } from "../fingerprint.ts";
import { HALF, Teeth } from "../Mark.tsx";
import { keys } from "./Setup.tsx";
import { EASE, go, kept, naira, spaced, UNLOCK, useApp, type Compare } from "./state.ts";

const PHASE = { Open: "Agreed", Locked: "Locked", Released: "Paid", Refunded: "Returned" } as const;
const saved = (visit: string): Compare | null => JSON.parse(kept.get(visit, "compare") ?? "null") as Compare | null;

/** The one thing to do next. */
function nudge(view: View): { title: string; words: string; button: string; run(): void } | null {
  const { deal } = view, heard = deal?.rows.some((r) => r.trader !== null);
  if (!deal) return null;
  if (deal.phase === "Open" && !deal.matched) return { title: `Deal ${spaced(deal.number)}`, words: heard ? "Your two versions are different. Nothing can lock yet." : "The farmer gave you this number.", button: heard ? "Check it again" : "Open it", run: () => go(heard ? "terms" : "new") };
  if (deal.phase === "Open") return { title: `Lock ${naira(deal.total)}`, words: "You both said the same deal. The farmer is waiting to load.", button: "Review and lock", run: () => go("deal") };
  if (deal.phase === "Locked") return { title: "At the truck?", words: "Check the bags, then pay the farmer.", button: "Release the money", run: () => go("deal") };
  return null;
}

export function Deals() {
  const { view, visit } = useApp(), next = nudge(view), { wallet } = view;
  return (
    <>
      <div className="balance">
        <p>Available, test money</p>
        <strong>{wallet?.money ? naira(wallet.money) : "\u20a6 ..."}</strong>
        <p>{view.deal?.phase === "Locked" ? `${naira(view.deal.total)} locked on Stellar` : view.linked ? `${view.linked.name}, ending ${view.linked.ending}` : "No bank account linked"}</p>
        <Teeth />
      </div>
      {next && (
        <div className="nudge">
          <h2>{next.title}</h2>
          <p>{next.words}</p>
          <button type="button" className="button main" onClick={() => { if (view.deal && !view.deal.matched) kept.set(visit, "number", view.deal.number); next.run(); }}>{next.button}<ArrowRight aria-hidden="true" /></button>
        </div>
      )}
      {view.deals.length > 0 ? (
        <ul className="rows">
          {view.deals.map((d) => (
            <li key={d.number}><button type="button" disabled={!d.current} onClick={() => go("deal")}>
              <span><strong>{d.what}</strong><small>{spaced(d.number)}, {d.day}</small></span>
              <span className="end"><strong>{naira(d.total)}</strong><small className={`state ${d.phase}`}>{PHASE[d.phase]}</small></span>
            </button></li>
          ))}
        </ul>
      ) : !next && <div className="empty"><h2>No deals yet</h2><p>A farmer dials or calls Entrambi and gets a six-digit number. Type it here to begin.</p></div>}
      <div className="foot"><button type="button" className={`button${next ? "" : " main"}`} onClick={() => { kept.set(visit, "number", ""); go("new"); }}>Enter a deal number</button></div>
    </>
  );
}

export function NewDeal() {
  const { view, visit } = useApp(), given = kept.get(visit, "number") ?? "", waiting = view.deal?.phase === "Open" ? view.deal.number : null;
  const [number, setNumber] = useState(given), [problem, setProblem] = useState<string | null>(null), [working, setWorking] = useState(false);
  const next = () => {
    setWorking(true);
    setProblem(null);
    find(visit, number).then(() => { kept.set(visit, "number", number); go(view.deals.some((d) => d.number === number && d.phase !== "Open") ? "deal" : "terms"); }, (e) => setProblem(e instanceof Problem ? e.message : "Please try again.")).finally(() => setWorking(false));
  };
  return (
    <>
      <h2>Type the farmer's deal number</h2>
      <p className="lead">The farmer reads it to you. It has six numbers.</p>
      <div className="six">
        <label className="unseen" htmlFor="number">Deal number</label>
        <input id="number" inputMode="numeric" autoComplete="off" maxLength={6} value={number} onChange={(e) => { setNumber(e.target.value.replace(/\D/g, "")); setProblem(null); }} />
        <div aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i} className={i === number.length ? "now" : ""}>{number[i] ?? ""}</span>)}</div>
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="foot">
        {waiting && number !== waiting && <button type="button" className="button" onClick={() => { setNumber(waiting); setProblem(null); }}>Use {spaced(waiting)}, from the farmer</button>}
        <button type="button" className="button main" disabled={number.length !== 6 || working} onClick={next}>Continue</button>
      </div>
    </>
  );
}

const lagos = (ahead: number) => new Date(Date.now() + 3600_000 + ahead * 86400_000).toISOString().slice(0, 10);
const shortDay = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`)).replace(",", "");
const UNITS = ["bag", "basket", "crate", "tuber"];
const only = (v: string) => Number(v.replace(/\D/g, "").slice(0, 9));

export function YourTerms() {
  const { view, visit, setView } = useApp(), number = kept.get(visit, "number") ?? view.deal?.number ?? "", old = saved(visit);
  const [t, set] = useState<{ item: string; unit: string; quantity: number; unitPrice: number; deliverBy: string }>(old?.number === number ? old.mine : { item: "", unit: "bag", quantity: 0, unitPrice: 0, deliverBy: "" });
  const [problem, setProblem] = useState<string | null>(null), [working, setWorking] = useState(false);
  const full = t.item.trim() !== "" && t.quantity > 0 && t.unitPrice > 0 && t.deliverBy !== "", { agreed } = view, sum = t.quantity * t.unitPrice;
  const compare = () => {
    setWorking(true);
    setProblem(null);
    say(visit, number, t).then(({ found, view: v }) => {
      if (found.is === "same") kept.set(visit, "code", found.code);
      kept.set(visit, "compare", JSON.stringify({ number, mine: t, found } satisfies Compare));
      setView(v);
      go("result");
    }, (e) => setProblem(e instanceof Problem ? e.message : "Please try again.")).finally(() => setWorking(false));
  };
  return (
    <>
      <h2>What did you agree?</h2>
      <p className="lead">Fill it in from memory. We compare it with what the farmer said.</p>
      <div className="sentence">
        I am buying <input aria-label="How many" inputMode="numeric" placeholder="10" size={Math.max(2, String(t.quantity || "").length)} value={t.quantity || ""} onChange={(e) => set({ ...t, quantity: only(e.target.value) })} />
        {" "}<select aria-label="Sold by the" value={t.unit} onChange={(e) => set({ ...t, unit: e.target.value })}>{[...new Set([...UNITS, t.unit])].map((u) => <option key={u} value={u}>{t.quantity === 1 ? u : `${u}s`}</option>)}</select>
        {" "}of <input aria-label="Produce" autoCapitalize="none" autoComplete="off" placeholder="maize" maxLength={30} size={Math.max(6, t.item.length)} value={t.item} onChange={(e) => set({ ...t, item: e.target.value })} />
        {" "}at <span className="with">{"\u20a6"}<input aria-label="Price for one, in naira" inputMode="numeric" placeholder="50,000" size={Math.max(6, t.unitPrice.toLocaleString("en").length)} value={t.unitPrice ? t.unitPrice.toLocaleString("en") : ""} onChange={(e) => set({ ...t, unitPrice: only(e.target.value) })} /></span>
        {" "}for one {t.unit}, delivered by <select aria-label="Deliver by" value={t.deliverBy} onChange={(e) => set({ ...t, deliverBy: e.target.value })}><option value="" disabled>which day</option>{Array.from({ length: 28 }, (_, i) => lagos(i)).map((d) => <option key={d} value={d}>{shortDay(d)}</option>)}</select>.
      </div>
      <p className="total"><span>Total</span><strong>{sum > 0 ? `\u20a6${sum.toLocaleString("en")}` : "\u20a60"}</strong></p>
      {agreed && view.deal?.number === number && (
        <p className="fill"><span>Fill it in for me</span>
          <button type="button" className="chip" onClick={() => set(agreed as Terms)}>The agreed deal</button>
          <button type="button" className="chip" onClick={() => set({ ...(agreed as Terms), unitPrice: Math.round(agreed.unitPrice * 0.9) })}>A lower price</button>
        </p>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="foot"><button type="button" className="button main" disabled={!full || working} onClick={compare}>{working ? "Comparing" : "Compare with the farmer"}</button></div>
    </>
  );
}

export function Result() {
  const { view, visit } = useApp(), now = saved(visit);
  useEffect(() => { if (!now) go("deals", true); }, [now]);
  if (!now) return null;
  const { found } = now, same = found.is === "same", rows = view.deal?.number === now.number ? view.deal.rows : [], wrong = found.is === "different" ? found.wrong.length : 0;
  const apart = same ? 0 : 7, move = { duration: 0.7, ease: EASE, delay: 0.15 };
  return (
    <>
      <svg className="meet" viewBox="-14 -2 68 44" aria-hidden="true">
        <motion.path className="mark-farmer" d={HALF.farmer} initial={{ x: -12 }} animate={{ x: -apart }} transition={move} />
        <motion.path className="mark-trader" d={HALF.trader} initial={{ x: 12 }} animate={{ x: apart }} transition={move} />
      </svg>
      <h2 role="status">{same ? "You both said the same deal" : found.is === "different" ? `${wrong === 1 ? "One part is" : "Two parts are"} different` : found.is === "blocked" ? "Too many tries" : found.is === "closed" ? "This deal is closed" : "This does not sound like the same deal"}</h2>
      <p className="lead">{same ? "Now you can lock the money. The farmer loads only after that." : found.is === "different" ? "Nothing can lock until both versions match." : found.is === "blocked" ? "Please wait an hour before trying again." : found.is === "closed" ? (found.state === null ? "We could not read Stellar just now. Please try again." : "The money for it is already locked, paid or returned.") : "Check the number with the farmer. We cannot tell you more."}</p>
      {found.is === "different" && (
        <dl className="versus">
          {rows.filter((r) => r.differs).map((r) => (
            <div key={r.label}><dt>{r.label}</dt><dd><small>You</small>{naira(r.trader ?? "")}</dd><dd><small>Farmer</small>{naira(r.farmer)}</dd></div>
          ))}
        </dl>
      )}
      {same && view.deal && <Facts deal={view.deal} />}
      <div className="foot">
        {same ? <button type="button" className="button main" onClick={() => go("deal")}>Review and lock</button>
          : found.is === "blocked" || (found.is === "closed" && found.state !== null) ? <button type="button" className="button main" onClick={() => go("deals")}>Back to deals</button>
          : <button type="button" className="button main" onClick={() => go("terms")}>Change my version</button>}
      </div>
    </>
  );
}

const Facts = ({ deal }: { deal: NonNullable<View["deal"]> }) => {
  const row = (name: string) => deal.rows.find((r) => r.label === name)?.farmer ?? "";
  return (
    <dl className="facts">
      <div><dt>Goods</dt><dd>{row("How many")} of {row("Produce")}</dd></div>
      <div><dt>Price for one</dt><dd>{naira(row("Price for one"))}</dd></div>
      <div><dt>Deliver by</dt><dd>{row("Deliver by")}</dd></div>
      <div><dt>Total</dt><dd><strong>{naira(deal.total)}</strong></dd></div>
    </dl>
  );
};

const STEPS = [["Open", "Agreed"], ["Locked", "Locked"], ["Released", "Paid"]] as const;

export function OneDeal() {
  const app = useApp(), { view, visit } = app, { deal } = view;
  useEffect(() => { if (!deal?.matched) go("deals", true); }, [deal?.matched]);
  if (!deal?.matched) return null;
  const at = deal.phase === "Refunded" ? 1 : STEPS.findIndex(([p]) => p === deal.phase), byDevice = deal.phase === "Open" ? view.wallet?.kind === "fingerprint" : view.lockedBy === "fingerprint";
  return (
    <>
      <p className="sum">{naira(deal.total)}</p>
      <p className="lead center">{deal.rows[1]!.farmer} of {deal.rows[0]!.farmer}, deal {spaced(deal.number)}</p>
      <ol className="steps" style={{ "--at": at } as CSSProperties}>{STEPS.map(([p, name], i) => <li key={p} className={i <= at ? "done" : ""} aria-current={i === at ? "step" : undefined}><span>{i <= at ? <Check aria-hidden="true" /> : i + 1}</span>{name}</li>)}</ol>
      {deal.phase === "Released" ? (
        <>
          <motion.div className="art good" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.4, ease: EASE }}><PackageCheck aria-hidden="true" /></motion.div>
          <h2 className="center">The farmer has been paid</h2>
          <p className="lead center">Released on Stellar, then credited by Practice Bank, which is simulated.</p>
        </>
      ) : <dl className="facts">
        <div><dt>Paid to</dt><dd>Farmer's practice bank</dd></div>
        <div><dt>Deliver by</dt><dd>{deal.rows[4]!.farmer}</dd></div>
        <div><dt>Refund after</dt><dd>{deal.backAfter}</dd></div>
      </dl>}
      {deal.phase === "Locked" && <button type="button" className="row-link" onClick={() => go("protect")}><ShieldCheck aria-hidden="true" /><span><strong>Can Entrambi take this money?</strong><small>Make our server try</small></span><ChevronRight aria-hidden="true" /></button>}
      {kept.get(visit, "code") === null && deal.phase === "Open" && <PageCode />}
      <p className="center"><button type="button" className="text" onClick={() => go(deal.phase === "Open" ? "terms" : "money")}>{deal.phase === "Open" ? "Compare again" : "See the record on Stellar"}</button></p>
      <div className="foot">
        {deal.phase === "Open" || deal.phase === "Locked"
          ? byDevice ? <ByDevice key={deal.phase} step={deal.phase === "Open" ? "lock" : "release"} /> : <ByTestKey />
          : <button type="button" className="button main" onClick={() => app.ringing ? app.goTo("farmer") : go("deals")}>{app.ringing ? "Answer the farmer's phone" : "Back to deals"}</button>}
      </div>
    </>
  );
}

/** After a real phone call, the code comes from the call instead of the app. */
function PageCode() {
  const { visit, view, setView } = useApp(), [code, setCode] = useState("");
  return (
    <div className="field"><label htmlFor="real-code">Code you heard on the call</label>
      <input id="real-code" inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); setCode(v); if (v.length === 6) { kept.set(visit, "code", v); setView({ ...view }); } }} />
    </div>
  );
}

function ByTestKey() {
  const { view, visit, run } = useApp(), code = kept.get(visit, "code"), deal = view.deal!, open = deal.phase === "Open", busy = view.busy !== null;
  return (
    <>
      <button type="button" className="button main" disabled={busy || (open && !code)} onClick={() => run(open ? "lock" : "release", code ?? "")}>{open ? `Lock ${naira(deal.total)}` : "Goods are fine, pay the farmer"}</button>
      <p className="hint">{open ? "Approved with the test key on our server." : "Someone you trust checks the bags first. This cannot be undone."}</p>
    </>
  );
}

/** One press on this device. The approval is fetched and checked before the press. */
function ByDevice({ step }: { step: "lock" | "release" }) {
  const { view, visit } = useApp(), [stage, setStage] = useState<"checking" | "ready" | "signing" | "stopped">("checking"), [problem, setProblem] = useState<string | null>(null);
  const ready = useRef<Ready | null>(null), code = kept.get(visit, "code") ?? "", deal = view.deal!, begun = useRef("");
  const attempt = async (now: "checking" | "signing", work: () => Promise<void>) => {
    setStage(now);
    setProblem(null);
    try {
      await work();
      if (now === "checking") setStage("ready");
    } catch (e) {
      const no = (await keys()).wasCancelled(e);
      if (!(e instanceof Problem) && !no) console.error(e);
      setProblem(e instanceof Problem ? e.message : no ? "Cancelled. No money moved." : "This device could not approve. No money moved.");
      setStage(now === "signing" && no ? "ready" : "stopped");
    }
  };
  const prepare = () => attempt("checking", async () => { ready.current = await (await keys()).prepare(visit, step, code); });
  const free = view.busy === null;
  useEffect(() => { if (free && begun.current !== step + code && (step === "release" || code)) { begun.current = step + code; void prepare(); } }, [free, step, code]);
  return (
    <>
      {stage === "ready" || stage === "signing" ? <p className="approves"><strong>{step === "lock" ? "You approve" : "You pay the farmer for"}</strong> {naira(ready.current?.words ?? "")} Nothing else.</p> : null}
      {problem && <p className="problem" role="alert">{problem}</p>}
      {stage === "stopped"
        ? <button type="button" className="button main" onClick={() => void prepare()}>Try again</button>
        : <button type="button" className="button main" disabled={stage !== "ready"} onClick={() => void attempt("signing", async () => (await keys()).approve(visit, ready.current!))}>{stage === "checking" ? "Checking the approval" : stage === "signing" ? "Waiting for you" : step === "lock" ? `Lock ${naira(deal.total)}` : "Goods are fine, pay the farmer"}</button>}
      <p className="hint">{step === "lock" ? `Approved with ${UNLOCK} on this device.` : "Someone you trust checks the bags first. This cannot be undone."}</p>
    </>
  );
}

export function Protect() {
  const { view, run } = useApp(), all = view.log.filter((e) => e.result === "refused"), refused = all.slice(Math.floor((all.length - 1) / 4) * 4), busy = view.busy !== null, { late } = view, locked = view.deal?.phase === "Locked";
  return (
    <>
      <h2>Make us try to take it</h2>
      <p className="lead">Our server sends four real transactions with its own key. Stellar decides.</p>
      <ul className="tries">
        {["Release the money itself", "Refund it before the deadline", "Name another trader", "Swap in its own payout account"].map((t, i) => {
          const r = refused[i];
          return <li key={t} className={r ? "refused" : ""}><span>{t}{r && <small>{r.why}</small>}</span>{r ? <a href={r.link} target="_blank" rel="noreferrer"><X aria-hidden="true" />Refused<span className="unseen"> on Stellar, opens the record</span></a> : <em>Not tried</em>}</li>;
        })}
      </ul>
      <div className="foot"><button type="button" className="button main" disabled={busy || !locked} onClick={() => run("steal")}>{busy && refused.length < 4 ? "Trying" : refused.length ? "Try again" : "Try to take the money"}</button></div>
      <h2 className="second">And if nobody delivers?</h2>
      <p className="lead">{late ? <Late late={late} /> : "We lock a second, smaller deal with a real one-minute deadline and let it pass."}</p>
      {view.canMiss && <button type="button" className="button wide" disabled={busy} onClick={() => run("late")}>Miss a deadline</button>}
    </>
  );
}

function Late({ late }: { late: NonNullable<View["late"]> }) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil(late.deadline - now)), sum = naira(late.total);
  return <span className="late" role="status">{late.phase === "Refunded" ? `The deadline passed. ${sum} went back to the trader, and nowhere else.` : left > 0 ? `${sum} is locked. ${left} seconds until the deadline.` : `The deadline has passed. Sending ${sum} back to the trader.`}</span>;
}

/** Every step that Stellar recorded, newest first. */
export function Record() {
  const { log } = useApp().view;
  return (
    <ul className="record">
      {log.length === 0 && <li className="none">Nothing yet. Each step will link to the public record.</li>}
      {[...log].reverse().map((e) => <li key={e.id} className={e.result}><a href={e.link} target="_blank" rel="noreferrer"><span>{naira(e.what)}{e.why && <small>Refused. {e.why}.</small>}</span><ExternalLink aria-hidden="true" /></a></li>)}
    </ul>
  );
}
