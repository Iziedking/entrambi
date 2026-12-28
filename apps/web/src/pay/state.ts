import { useCallback, useEffect, useRef, useState } from "react";
import { MARGIN_SECONDS } from "@entrambi/core/status";
import { checkPayment, Problem, type Payment } from "../api.ts";

export const naira = (n: number) => `₦${n.toLocaleString("en")}`;
export const sayDay = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T00:00:00Z`)).replace(",", "");
/** The last day before the buyer can take the money back. */
export const lastDay = (p: Payment) => sayDay(new Date(Date.parse(p.refund_after) + 3600_000 - 1000).toISOString().slice(0, 10));
/** Too close to the deadline for the goods to travel, so nobody should lock money now. */
export const tooOld = (p: Payment) => Date.now() >= Date.parse(p.refund_after) - MARGIN_SECONDS * 1000;
export const words = (e: unknown) => (e instanceof Problem ? e.message : "Something went wrong. Nothing is shown as done unless Stellar recorded it. Please try again.");

const EVERY = 3000, OWN = "entrambi-my-requests", LOCKED = "entrambi-locked:";
const own = (): string[] => JSON.parse(localStorage.getItem(OWN) ?? "[]") as string[];
/** This browser made the request, so the person here is the seller. */
export const isMine = (id: string) => own().includes(id);
export const keepAsMine = (id: string) => localStorage.setItem(OWN, JSON.stringify([...own(), id].slice(-50)));
/** This browser holds the key that locked the money. */
export const lockedHere = (id: string) => localStorage.getItem(LOCKED + id) !== null;

/** One payment, asked for again every few seconds while the page is open. */
export function usePayment(id: string | undefined, first?: Payment) {
  const [payment, setPayment] = useState(first), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null);
  const turn = useRef(0);
  /** A slow answer must not replace a newer one. */
  const take = useCallback((p: Payment, n: number) => { if (n === turn.current) setPayment((old) => ({ ...p, pay_url: p.pay_url ?? old?.pay_url ?? "" })); }, []);
  useEffect(() => {
    if (!id) return;
    let on = true;
    const look = async () => {
      if (document.hidden) return;
      const n = ++turn.current;
      try {
        const p = await checkPayment(id);
        if (on) { take(p, n); setProblem((old) => (old?.startsWith("No connection") ? null : old)); }
      } catch (e) { if (on) setProblem(words(e)); }
    };
    void look();
    const timer = setInterval(look, EVERY);
    return () => { on = false; clearInterval(timer); };
  }, [id, take]);
  const run = useCallback(async (say: string, work: () => Promise<Payment | void>) => {
    setBusy(say);
    setProblem(null);
    try {
      const p = await work();
      if (p) take(p, ++turn.current);
      return true;
    } catch (e) { setProblem(words(e)); return false; } finally { setBusy(null); }
  }, [take]);
  return { payment, setPayment, problem, busy, run };
}
