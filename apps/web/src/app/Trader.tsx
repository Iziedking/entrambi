import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, Handshake, UserRound, Wallet } from "lucide-react";
import { DEPTH, EASE, go, kept, useApp, useScreen, type Screen } from "./state.ts";
import { Approval, LinkBank } from "./Setup.tsx";
import { Deals, NewDeal, OneDeal, Protect, Result, YourTerms } from "./Deals.tsx";
import { About, Account, Money } from "./Account.tsx";

const TABS = [["deals", "Deals", Handshake], ["money", "Money", Wallet], ["account", "Account", UserRound]] as const;
const TAB_OF: Partial<Record<Screen, (typeof TABS)[number][0]>> = { bank: "money", account: "account", approval: "account", about: "account", money: "money" };
const TITLE: Record<Screen, string> = {
  deals: "Deals", new: "New deal", terms: "Your side of the deal", result: "Comparison", deal: "Deal", protect: "Test the lock",
  money: "Money", bank: "Bank account", account: "Account", approval: "How you approve", about: "About this preview",
};
/** Where the back arrow goes. */
const UP: Partial<Record<Screen, Screen>> = { new: "deals", terms: "new", result: "deals", deal: "deals", protect: "deal", bank: "money", approval: "account", about: "account" };
const VIEWS: Record<Screen, () => ReactNode> = {
  deals: Deals, new: NewDeal, terms: YourTerms, result: Result, deal: OneDeal, protect: Protect, money: Money, bank: LinkBank, account: Account, approval: Approval, about: About,
};

export function Trader() {
  const { view, visit, problem } = useApp(), asked = useScreen(), before = useRef(asked), body = useRef<HTMLDivElement>(null);
  // First how to approve, then the bank account. Both can be changed later in Account.
  const setup = kept.get(visit, "approve") === null && view.wallet?.kind !== "fingerprint" ? "approval" : !view.linked && kept.get(visit, "bank") === null ? "bank" : null;
  const screen: Screen = setup ?? asked, Shown = VIEWS[screen], up = setup ? undefined : UP[screen];
  const way = DEPTH[screen] - DEPTH[before.current];
  useEffect(() => { before.current = screen; body.current?.scrollTo({ top: 0, behavior: "instant" }); }, [screen]);
  return (
    <div className={`app${setup ? " setup" : ""}`}>
      <header className="app-bar">
        {up ? <button type="button" className="icon" aria-label="Back" onClick={() => go(up)}><ChevronLeft aria-hidden="true" /></button> : <span />}
        <h1>{setup ? `Set up, ${setup === "approval" ? 1 : 2} of 2` : TITLE[screen]}</h1>
        {setup ? <span /> : <button type="button" className="tag" onClick={() => go("about")}>Test mode</button>}
      </header>
      <div className="app-body" ref={body}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={screen} className={`screen ${screen}`} initial={{ opacity: 0, x: way === 0 ? 0 : way > 0 ? 28 : -28 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.24, ease: EASE }}>
            <Shown />
          </motion.div>
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {(view.busy && view.ready || problem) && (
          <motion.p className={`toast${problem && !view.busy ? " bad" : ""}`} role={problem && !view.busy ? "alert" : "status"} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }} transition={{ duration: 0.22, ease: EASE }}>
            {view.busy ? <><i aria-hidden="true" />{view.busy}</> : problem}
          </motion.p>
        )}
      </AnimatePresence>
      {!setup && (
        <nav className="tabs" aria-label="App">
          {TABS.map(([to, name, Icon]) => (
            <button type="button" key={to} aria-current={(TAB_OF[screen] ?? "deals") === to ? "page" : undefined} onClick={() => go(to)}><Icon aria-hidden="true" />{name}</button>
          ))}
        </nav>
      )}
    </div>
  );
}
