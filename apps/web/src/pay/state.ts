import { useCallback, useEffect, useRef, useState } from "react";
import { MARGIN_SECONDS } from "@entrambi/core/status";
import type { ChainName } from "@entrambi/core/cctp";
import { checkPayment, Problem, type Payment } from "../api.ts";

export const price = ({ amount, currency }: Pick<Payment, "amount" | "currency">) => (currency === "USDC" ? `${amount.toLocaleString("en")} USDC` : `₦${amount.toLocaleString("en")}`);
export const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
/** Stellar's wallet is an extension for computers, so a phone is not offered it. */
export const canUseOwnWallet = (p: Payment) => p.currency === "USDC" && matchMedia("(pointer: fine)").matches;
export const WALLET_LINK = "https://chromewebstore.google.com/detail/freighter/bcacfldlkkdogcmkkibnjlakofdplcbk";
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

/** A payment that left another chain, kept until its money is locked on Stellar. */
export interface Trip { chain: ChainName; hash: string }
const TRIP = "entrambi-trip:";
export const tripOf = (id: string) => JSON.parse(localStorage.getItem(TRIP + id) ?? "null") as Trip | null;
export const keepTrip = (id: string, trip: Trip | null) => (trip ? localStorage.setItem(TRIP + id, JSON.stringify(trip)) : localStorage.removeItem(TRIP + id));
/** Where a release sends the money, in the seller's own words. */
export const payee = ({ bank, pay_to }: Payment) => (bank ? `${bank.name}, bank account ending ${bank.ending}` : `the seller's Stellar account ${short(pay_to)}`);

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
  const run = useCallback(async (say: string, work: (tell: (now: string) => void) => Promise<Payment | void>) => {
    setBusy(say);
    setProblem(null);
    try {
      const p = await work(setBusy);
      if (p) take(p, ++turn.current);
      return true;
    } catch (e) { setProblem(words(e)); return false; } finally { setBusy(null); }
  }, [take]);
  return { payment, setPayment, problem, busy, run };
}
