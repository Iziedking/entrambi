import { createContext, useContext, useEffect, useState } from "react";
import type { Act, Compared, Side, Terms, View } from "../api.ts";

/** The trader's screens. The address carries the screen, so the back button works. */
export const SCREENS = ["deals", "new", "terms", "result", "deal", "protect", "money", "bank", "account", "approval", "about"] as const;
export type Screen = (typeof SCREENS)[number];
/** Tabs sit at the root. Everything else opens on top of one of them. */
export const DEPTH: Record<Screen, number> = { deals: 0, money: 0, account: 0, new: 1, bank: 1, approval: 1, about: 1, terms: 2, deal: 2, result: 3, protect: 3 };

export interface Compare { number: string; mine: Terms; found: Compared }
export interface Shared {
  visit: string;
  view: View;
  setView(v: View): void;
  /** Starts one piece of work on Stellar. The result arrives in `view`. */
  run(what: Act, code?: string): void;
  problem: string | null;
  fail(e: unknown): void;
  side: Side;
  /** Which of the five parts of a sale we are in. */
  part: number;
  /** How the farmer is giving the deal right now. */
  using: "call" | "dial" | null;
  setUsing(using: "call" | "dial" | null): void;
  /** The locked deal that the farmer has already asked about. */
  checked: string | null;
  setChecked(number: string): void;
  /** On a small screen this also changes which phone is showing. */
  goTo(side: Side): void;
  /** Hands the farmer's number to the trader's app. */
  open(number: string): void;
  ringing: boolean;
  answered(): void;
  again(): void;
}
export const Ctx = createContext<Shared | null>(null);
export const useApp = () => useContext(Ctx)!;

const screenNow = (): Screen => { const s = location.hash.slice(1) as Screen; return SCREENS.includes(s) ? s : "deals"; };
export const go = (to: Screen, replace = false) => {
  if (screenNow() === to) return;
  if (replace) { history.replaceState(null, "", `#${to}`); dispatchEvent(new HashChangeEvent("hashchange")); } else location.hash = to;
};
export function useScreen(): Screen {
  const [screen, set] = useState(screenNow);
  useEffect(() => { const change = () => set(screenNow()); addEventListener("hashchange", change); addEventListener("popstate", change); return () => { removeEventListener("hashchange", change); removeEventListener("popstate", change); }; }, []);
  return screen;
}

/** Kept in this tab only, and only for this demo. */
export const kept = {
  get: (visit: string, name: string) => sessionStorage.getItem(`${visit}:${name}`),
  set: (visit: string, name: string, value: string) => sessionStorage.setItem(`${visit}:${name}`, value),
};

/** Matches the one-phone layout in app.css. */
const SMALL = matchMedia("(max-width: 60rem)");
export function useSmall() {
  const [small, set] = useState(SMALL.matches);
  useEffect(() => { const change = () => set(SMALL.matches); SMALL.addEventListener("change", change); return () => SMALL.removeEventListener("change", change); }, []);
  return small;
}

/** "500,000 naira" as people write it. */
export const naira = (words: string) => words.replace(/([\d,]+) naira/g, "\u20a6$1");
export const spaced = (number: string) => `${number.slice(0, 3)} ${number.slice(3)}`;
/** What this device calls its own check. */
export const UNLOCK = /iPhone|iPad/.test(navigator.userAgent) ? "Face ID or Touch ID" : /Macintosh/.test(navigator.userAgent) ? "Touch ID" : "fingerprint or face";
export const EASE = [0.22, 1, 0.36, 1] as const;
