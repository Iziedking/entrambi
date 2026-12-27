import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { act, look, Problem, start, type Side, type View } from "../api.ts";
import type { Loading } from "../Gate.tsx";
import { Name } from "../Mark.tsx";
import { Guide, partOf, turnOf } from "./Guide.tsx";
import { Ctx, go, kept, useSmall, type Shared } from "./state.ts";
import { Handset } from "./Handset.tsx";
import { Trader } from "./Trader.tsx";
import "./app.css";

/** The wallet is usually ready in seconds. If Stellar is slow, let the visitor in and say so there. */
const LONGEST_WAIT = 8000;

/** Whose turn it is. */
const turn = (view: View, ringing: boolean, checked: string | null): Side => (ringing ? "farmer" : turnOf(partOf(view, checked)));

/** The two halves of the mark, as two places: the farmer's phone and the trader's app. */
export function Stage({ onLoading }: { onLoading(now: Loading): void }) {
  const [visit, setVisit] = useState<string | null>(null), [view, setView] = useState<View | null>(null);
  const [problem, setProblem] = useState<string | null>(null), [ended, setEnded] = useState(false);
  const [heard, setHeard] = useState<string | null>(null), [shown, setShown] = useState<Side>("farmer"), small = useSmall();
  const [checked, setChecked] = useState<string | null>(null), [using, setUsing] = useState<Shared["using"]>(null);

  const fail = useCallback((e: unknown) => {
    setProblem(e instanceof Problem ? e.message : "Something went wrong. Please try again.");
    if (e instanceof Problem && e.ended) setEnded(true);
  }, []);
  const begin = useCallback(() => {
    setProblem(null);
    start().then((r) => { sessionStorage.setItem("visit", r.visit); setVisit(r.visit); setView(r.view); }, fail);
  }, [fail]);
  // A reload in the same tab comes back to the same demo, if it is still there.
  useEffect(() => {
    const old = sessionStorage.getItem("visit");
    if (!old) return begin();
    look(old).then((v) => { setVisit(old); const asked = kept.get(old, "checked"); setHeard(kept.get(old, "heard")); setChecked(asked); setShown((kept.get(old, "side") as Side | null) ?? turn(v, false, asked)); setView(v); }, begin);
  }, [begin]);

  // Look for news from Stellar.
  useEffect(() => {
    if (!visit || ended) return;
    const t = setInterval(() => { if (!document.hidden) look(visit).then((v) => { setView(v); setProblem(null); }, fail); }, 1500);
    return () => clearInterval(t);
  }, [visit, ended, fail]);

  // The loading screen follows real steps: the demo exists, then its test wallet is ready.
  const [waited, setWaited] = useState(false), exists = view !== null, ready = view?.ready ?? false, doing = view?.busy;
  const stuck = exists && !ready && !doing ? view.problem : undefined, broken = exists ? stuck : problem;
  useEffect(() => { if (!exists) return; const t = setTimeout(() => setWaited(true), LONGEST_WAIT); return () => clearTimeout(t); }, [exists]);
  useEffect(() => {
    onLoading({
      progress: !exists ? 0 : ready || ended || (waited && !stuck) ? 2 : 1,
      words: broken
        ? <><p role="alert">{broken}</p><button type="button" className="button main" onClick={begin}>Try again</button></>
        : <p role="status">{exists ? `${doing ?? "Almost ready"}.` : "Opening Entrambi."}</p>,
    });
  }, [exists, ready, waited, ended, doing, stuck, broken, begin, onLoading]);

  const goTo = useCallback((side: Side) => { setShown(side); if (visit) kept.set(visit, "side", side); scrollTo({ top: 0, behavior: "instant" }); }, [visit]);
  const ringing = view?.ring != null && view.ring.number !== heard;
  const shared = useMemo<Shared | null>(() => (visit && view ? {
    visit, view, setView, problem: problem ?? view.problem, fail, ringing, goTo, side: turn(view, ringing, checked), part: partOf(view, checked), using, setUsing, checked,
    setChecked: (number) => { kept.set(visit, "checked", number); setChecked(number); },
    run: (what, code) => { setProblem(null); act(visit, what, code).then(setView, fail); },
    open: (number) => { kept.set(visit, "number", number); go("new"); goTo("trader"); },
    answered: () => { kept.set(visit, "heard", view.ring!.number); setHeard(view.ring!.number); },
    again: () => { sessionStorage.clear(); location.assign(`/app${location.search}`); },
  } : null), [visit, view, problem, fail, ringing, goTo, checked, using]);

  if (!shared) return null;
  if (ended) {
    return (
      <main className="ended">
        <h1>This session has ended</h1>
        <p role="alert">{problem}</p>
        <button type="button" className="button main" onClick={shared.again}>Start again</button>
      </main>
    );
  }
  return (
    <Ctx value={shared}>
      <div className={`stage on-${shown}`}>
        <div className="stage-top">
        <header className="stage-bar">
          <a className="name" href="/"><Name /></a>
          <div className="switch" role="group" aria-label="Whose phone to show">
            {(["farmer", "trader"] as const).map((s) => (
              <button type="button" key={s} aria-pressed={shown === s} onClick={() => goTo(s)}>{s === "farmer" ? "Farmer" : "Trader"}{s === "farmer" && ringing && shown !== s && <span className="dot"><span className="unseen"> phone ringing</span></span>}</button>
            ))}
          </div>
        </header>
        <Guide shown={small ? shown : shared.side} />
        </div>
        {(!small || shown === "farmer") && <Half side="farmer" title="Farmer" words="Any phone. No app, no internet." next={shared.side === "farmer"}><Handset /></Half>}
        {(!small || shown === "trader") && <Half side="trader" title="Trader" words="The Entrambi app." next={shared.side === "trader"}><Trader /></Half>}
      </div>
    </Ctx>
  );
}

function Half({ side, title, words, next, children }: { side: Side; title: string; words: string; next: boolean; children: ReactNode }) {
  return (
    <section className={`side ${side}${next ? " next" : ""}`} aria-label={title}>
      <p className="side-title"><strong>{title}</strong> <span>{words}</span>{next && <em>Next step</em>}</p>
      {children}
    </section>
  );
}
