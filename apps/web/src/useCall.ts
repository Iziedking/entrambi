import { useCallback, useEffect, useRef, useState } from "react";
import { Problem, step, type Reply, type Side, type View } from "./api.ts";
import { hush, speak, wake } from "./voice.ts";

export interface Call {
  /** What was last said or typed on this phone. */
  mine: string;
  reply: Reply | null;
  sending: boolean;
  problem: string | null;
  dial(): void;
  say(words: string): void;
  type(keys: string): void;
  /** Shows a call that Entrambi made to this phone. */
  answer(words: string): void;
  /** Resolves when the last words have been read aloud. */
  finished(): Promise<void>;
}

export function useCall(side: Side, visit: string | null, onView: (v: View) => void): Call {
  const [mine, setMine] = useState(""), [reply, setReply] = useState<Reply | null>(null);
  const [sending, setSending] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const id = useRef(""), voice = useRef<Promise<void>>(Promise.resolve()), busy = useRef(false);

  const go = useCallback(async (n: number, input: { speech?: string; keys?: string }) => {
    if (!visit || busy.current) return;
    busy.current = true;
    setSending(true);
    setProblem(null);
    hush();
    wake();
    try {
      const r = await step(visit, side, id.current, n, input);
      setReply(r.reply);
      onView(r.view);
      voice.current = speak(r.reply.say);
    } catch (e) {
      setProblem(e instanceof Problem ? e.message : "Something went wrong. Please try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }, [visit, side, onView]);

  // "One moment": wait, then ask again.
  useEffect(() => {
    if (reply?.expect !== "wait" || sending) return;
    const t = setTimeout(() => void go(reply.step, {}), problem ? 3000 : 1000);
    return () => clearTimeout(t);
  }, [reply, sending, problem, go]);

  return {
    mine, reply, sending, problem,
    dial: () => { id.current = crypto.randomUUID(); setMine(""); setReply(null); void go(0, {}); },
    say: (words) => { if (reply) { setMine(words); void go(reply.step, { speech: words }); } },
    type: (keys) => { if (reply) { setMine(keys.split("").join(" ")); void go(reply.step, { keys }); } },
    answer: (words) => { setMine(""); setProblem(null); setReply({ step: 0, say: words, expect: "end" }); hush(); voice.current = speak(words); },
    finished: () => voice.current,
  };
}
