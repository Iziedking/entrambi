import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { dial, Problem, type Reply, type View } from "../api.ts";
import { useCall, type Call } from "../useCall.ts";
import { hush } from "../voice.ts";
import { EASE, spaced, useApp } from "./state.ts";
import { RealPhone } from "./RealPhone.tsx";

/** A practice code. A real one must be assigned by the regulator and the phone networks. */
export const CODE = "*000*368#";
const KEYS = "123456789*0#".split(""), LETTERS: Record<string, string> = { 2: "abc", 3: "def", 4: "ghi", 5: "jkl", 6: "mno", 7: "pqrs", 8: "tuv", 9: "wxyz" };
type Mode = "idle" | "dial" | "call";
type Purpose = "sell" | "check";

/** What this farmer would type on each screen. */
export function typical(say: string, purpose: Purpose, number?: string): string | null {
  if (/Sell my harvest/.test(say)) return purpose === "check" ? "2" : "1";
  if (/What are you selling|How is it sold/.test(say)) return "1";
  if (/How many/.test(say)) return "10";
  if (/Price for one/.test(say)) return "50000";
  if (/which day/.test(say)) return "5";
  if (/practice bank/.test(say)) return "101";
  if (/1 Yes/.test(say)) return "1";
  if (/deal code/.test(say)) return number ?? null;
  return null;
}

interface Dial { reply: Reply | null; sending: boolean; problem: string | null; start(): void; send(keys: string): void; close(): void }
function useDial(visit: string, onView: (v: View) => void): Dial {
  const [reply, setReply] = useState<Reply | null>(null), [sending, setSending] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const id = useRef(""), busy = useRef(false);
  const step = useCallback(async (n: number, keys: string) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setProblem(null);
    const mine = id.current;
    try {
      const r = await dial(visit, mine, n, keys);
      if (mine === id.current) setReply(r.reply);
      onView(r.view);
    } catch (e) {
      setProblem(e instanceof Problem ? e.message : "No answer. Please try again.");
    } finally { busy.current = false; setSending(false); }
  }, [visit, onView]);
  useEffect(() => {
    if (reply?.expect !== "wait" || sending) return;
    const t = setTimeout(() => void step(reply.step, ""), problem ? 3000 : 900);
    return () => clearTimeout(t);
  }, [reply, sending, problem, step]);
  return {
    reply, sending, problem,
    start: () => { id.current = crypto.randomUUID(); setReply(null); void step(0, ""); },
    send: (keys) => { if (reply) void step(reply.step, keys); },
    close: () => { id.current = ""; setReply(null); setProblem(null); },
  };
}

interface Choice { label: string; run(): void }
/** What a farmer would say or press at this point of a call. */
function choicesFor(call: Call, view: View): Choice[] {
  const { reply } = call, sentence = view.examples.farmer;
  if (!reply || call.sending || reply.expect === "wait" || reply.expect === "end") return [];
  const type = (keys: string, label = `Press ${keys}`): Choice => ({ label, run: () => call.type(keys) }), say: Choice = { label: `Say "${sentence}"`, run: () => call.say(sentence) };
  if (reply.keys === 6) return view.deal ? [type(view.deal.number, `Type ${spaced(view.deal.number)}`), say] : [say];
  if (reply.keys === 3) return [type("101", "Type 101, a practice account")];
  if (reply.keys === 1) return /check the money/.test(reply.say) ? [type("1", "Press 1 to check the money")] : [type("1", "Press 1, that is right"), type("2", "Press 2 to change it")];
  return [say];
}

export function Handset() {
  const app = useApp(), { view, visit, setView, ringing } = app, { deal } = view;
  const [mode, setMode] = useState<Mode>("idle"), [typed, setTyped] = useState(""), [auto, setAuto] = useState<Purpose | "speak" | null>(null), { checked, setChecked, setUsing } = app;
  const line = useDial(visit, setView), call = useCall("farmer", visit, setView), lcd = useRef<HTMLDivElement>(null);
  const { reply } = mode === "dial" ? line : call, sending = mode === "dial" ? line.sending : call.sending, over = reply?.expect === "end";
  const typing = mode === "dial" && reply?.expect === "keys" && !sending;
  const keysOn = mode === "idle" ? view.ready : typing || (mode === "call" && !sending && (reply?.expect === "keys" || reply?.expect === "either"));
  useEffect(() => {
    setTyped("");
    const box = lcd.current, say = box?.querySelector<HTMLElement>(".say");
    box?.scrollTo(0, say && box.scrollHeight > box.clientHeight ? say.offsetTop - 8 : 0); // the newest words first
  }, [reply]);

  useEffect(() => { setUsing(mode === "idle" || over ? null : mode); }, [mode, over, setUsing]);

  const home = () => { setAuto(null); setMode("idle"); setTyped(""); line.close(); hush(); };
  const begin = () => { setMode("dial"); setTyped(""); line.start(); };
  const ring = () => { setAuto(null); setMode("call"); call.dial(); };
  const play = () => { home(); setMode("call"); setAuto("speak"); call.dial(); };

  // One tap plays the farmer's part, one key at a time, through the same steps as typing by hand.
  useEffect(() => {
    if (!auto || auto === "speak") return;
    if (mode === "idle") {
      if (typed === CODE) { const t = setTimeout(begin, 350); return () => clearTimeout(t); }
      const t = setTimeout(() => setTyped(CODE.slice(0, typed.length + 1)), typed ? 70 : 250);
      return () => clearTimeout(t);
    }
    if (over) { setAuto(null); return; }
    if (!typing) return;
    const answer = typical(reply!.say, auto, deal?.number);
    if (answer === null) { setAuto(null); return; }
    const done = typed === answer, t = setTimeout(() => (done ? line.send(answer) : setTyped(answer.slice(0, typed.length + 1))), done ? 380 : typed ? 90 : 700);
    return () => clearTimeout(t);
  }, [auto, mode, typed, typing, over]);
  // The same for a call: let Entrambi finish, then say or press what a farmer would.
  useEffect(() => {
    if (auto !== "speak" || mode !== "call" || !call.reply || call.sending) return;
    if (over) { setAuto(null); return; }
    const all = choicesFor(call, view), next = call.reply.keys === 6 ? all.at(-1) : all[0];
    if (!next) return;
    let old = false, t: ReturnType<typeof setTimeout>;
    void call.finished().then(() => { if (!old) t = setTimeout(next.run, 1100); });
    return () => { old = true; clearTimeout(t); };
  }, [auto, mode, call.reply, call.sending, over]);
  useEffect(() => { if (over && deal?.phase === "Locked" && /locked/i.test(reply!.say)) setChecked(deal.number); }, [over]);

  const press = (key: string) => {
    if (auto) setAuto(null);
    if (mode === "call") {
      if (key === "*") return setTyped("");
      if (key === "#") return typed ? call.type(typed) : undefined;
      const all = typed + key;
      return call.reply?.keys === all.length ? call.type(all) : setTyped(all.slice(0, 10));
    }
    const all = (typed + key).slice(0, 12);
    setTyped(all);
    if (mode === "idle" && all === CODE) begin();
  };
  const answer = () => { app.answered(); setMode("call"); call.answer(view.ring!.say); };

  const suggestion = typing && !auto ? typical(reply!.say, deal ? "check" : "sell", deal?.number) : null;
  const choices = mode === "call" ? choicesFor(call, view) : [];
  const status = ringing ? "Incoming call" : mode === "idle" ? "Entrambi" : sending ? "Please wait" : mode === "dial" ? CODE : over ? "Call ended" : "On the line";
  const heard = deal?.rows.some((r) => r.trader !== null), locked = deal?.phase === "Locked", number = deal?.phase === "Open" ? deal.number : null;

  return (
    <>
      <div className={`handset${ringing ? " ringing" : ""}`}>
        <div className="lcd" ref={lcd} role="group" aria-label="Phone screen" tabIndex={0}>
          <p className="lcd-top"><span>{status}</span><span aria-hidden="true">{ringing ? "" : "2G"}</span></p>
          {ringing ? <div className="lcd-idle"><p className="lcd-big" role="status">Entrambi is calling</p></div>
            : mode === "idle" ? (
              <div className="lcd-idle">
                {typed ? <p className="lcd-big">{typed}</p> : number ? <><p>Deal number</p><p className="lcd-big">{spaced(number)}</p><p>Not locked yet. Do not load.</p></> : <><p>Dial</p><p className="lcd-big">{CODE}</p><p>or call Entrambi</p></>}
              </div>
            ) : (
              <>
                {mode === "call" && call.mine && <p className="lcd-mine"><span className="unseen">You said or typed: </span>{call.mine}</p>}
                <p className={`say${(reply?.say.length ?? 0) > 100 ? " long" : ""}`} role="status">{reply?.say.replace(/\b(\d{3}) (?=\d{3}\b)/g, "$1\u00a0") ?? "Connecting"}</p>
                {typing && <p className="lcd-input"><span className="unseen">Typed: </span>{typed}<i aria-hidden="true" /></p>}
                {mode === "call" && typed && <p className="lcd-input">{typed}</p>}
              </>
            )}
        </div>
        <div className="soft">
          {ringing ? <button type="button" className="green" onClick={answer}>Answer</button>
            : mode === "idle" ? <><button type="button" className="green" disabled={!view.ready || auto !== null} onClick={ring}>Call</button><button type="button" disabled={!typed} onClick={() => { setAuto(null); setTyped(""); }}>Clear</button></>
            : mode === "dial" ? <><button type="button" disabled={!typing || !typed || auto !== null} onClick={() => line.send(typed)}>Send</button><button type="button" onClick={home}>{over ? "Close" : "Cancel"}</button></>
            : <button type="button" className={over ? "" : "red"} onClick={home}>{over ? "Close" : "Hang up"}</button>}
        </div>
        <div className="keys" role="group" aria-label="Keypad">
          {KEYS.map((k) => <button type="button" key={k} disabled={!keysOn || ringing || auto !== null} onClick={() => press(k)}>{k}<small aria-hidden="true">{LETTERS[k] ?? ""}</small></button>)}
        </div>
      </div>

      <div className="coach">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={ringing ? "ring" : `${mode}${over}${auto ?? ""}${deal?.phase ?? ""}${choices[0]?.label ?? ""}${suggestion ?? ""}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: EASE }} className={auto === null && choices.length > 1 ? "two" : mode === "idle" && !deal ? "first" : undefined}>
            {ringing ? <p>Released on Stellar, so Entrambi calls.</p>
              : auto === "speak" ? <><p role="status">{call.mine.length > 12 ? "The farmer checks each part." : "The farmer calls Entrambi."}</p><button type="button" className="button" onClick={() => setAuto(null)}>Answer for the farmer</button></>
              : auto ? <p role="status">{auto === "sell" ? "The farmer is dialling." : "The farmer checks before loading."}</p>
              : suggestion ? <button type="button" className="button main" onClick={() => line.send(suggestion)}>Type {suggestion}</button>
              : choices.length > 0 ? choices.map((c, i) => <button type="button" key={c.label} className={`button${i === 0 ? " main" : ""}`} onClick={c.run}>{c.label}</button>)
              : mode !== "idle" && !over ? <p role="status">One moment.</p>
              : !deal ? <><button type="button" className="button main" disabled={!view.ready} onClick={play}>Play the farmer's call</button><button type="button" className="button plain" disabled={!view.ready} onClick={() => { home(); setAuto("sell"); }}>Watch the farmer dial</button></>
              : number && !deal.matched && heard ? <><p>The two versions are different.</p><button type="button" className="button main" onClick={() => app.goTo("trader")}>Go to the trader's app</button></>
              : number && !deal.matched ? <><p>The trader needs this number.</p><button type="button" className="button main" onClick={() => app.open(number)}>Give {spaced(number)} to the trader</button></>
              : locked && checked !== deal.number ? <><p>The trader has locked the money.</p><button type="button" className="button main" onClick={() => { home(); setAuto("check"); }}>Dial to check before loading</button></>
              : deal.phase === "Released" ? <><p>Paid into the farmer's practice bank account.</p><button type="button" className="button" onClick={play}>Sell another harvest</button></>
              : <><p>{locked ? "Now the farmer can load." : "The trader is ready to lock the money."}</p><button type="button" className="button main" onClick={() => app.goTo("trader")}>Go to the trader's app</button></>}
          </motion.div>
        </AnimatePresence>
        {(line.problem ?? call.problem) && <p className="problem" role="alert">{line.problem ?? call.problem}</p>}
      </div>
      <RealPhone />
    </>
  );
}
