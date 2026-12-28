import { AnimatePresence, motion } from "motion/react";
import type { Side, View } from "../api.ts";
import { EASE, go, useApp, useSmall } from "./state.ts";

/** A sale has five parts, like the five teeth of the mark. */
export const PARTS = ["Farmer says it", "Trader says it", "Money locks", "Farmer checks", "Trader pays"] as const;
/** Whose turn it is in each part. */
const TURN: readonly Side[] = ["farmer", "trader", "trader", "farmer", "trader"];

/** Where this sale is now, from what Stellar and the comparison show. 5 means paid. */
export function partOf({ deal }: View, checked: string | null): number {
  if (!deal) return 0;
  if (deal.phase === "Open") return deal.matched ? 2 : 1;
  if (deal.phase === "Locked") return checked === deal.number ? 4 : 3;
  return 5;
}
export const turnOf = (part: number): Side => TURN[part] ?? "farmer";

/** What does the work in this part, and why. Kept to two lines on a phone. */
function reason(part: number, using: "call" | "dial" | null): [string, string] {
  switch (part) {
    case 0: return using === "call" ? ["AI listens.", "It turns the farmer's sentence into five terms. It decides nothing."]
      : using === "dial" ? ["No AI here.", "The farmer picks each part from short menus."]
      : ["Start with the farmer.", "Play the call. AI turns one sentence into the five parts of a deal."];
    case 1: return ["Now the trader.", "Enter the number and your own version. Code compares the two, and one difference stops the sale."];
    case 2: return ["Lock the money.", "Stellar holds the full amount in a public contract before the truck is loaded."];
    case 3: return ["Back to the farmer.", "Check before loading. Any phone can ask, and the answer comes from Stellar."];
    case 4: return ["Release the payment.", "The trader sees the goods first. Until then Stellar holds the money, and even we cannot take it."];
    default: return ["Sale complete.", "The farmer needed no app, no wallet and no internet."];
  }
}

export function Guide({ shown }: { shown: Side }) {
  const { view, part, using, goTo } = useApp(), small = useSmall(), [lead, words] = reason(part, using), turn = turnOf(part);
  const link: [string, () => void] | null = small && shown === "trader" && turn === "farmer" && part < 5 ? ["Go to the farmer", () => goTo("farmer")]
    : part === 4 ? ["Run the attack", () => { go("protect"); goTo("trader"); }]
    : part === 5 && view.log.length > 0 ? ["See the record", () => { go("money"); goTo("trader"); }] : null;
  return (
    <section className="guide" aria-label="Where this sale is">
      <ol>{PARTS.map((name, i) => <li key={name} className={i < part ? "done" : i === part ? "now" : ""} aria-current={i === part ? "step" : undefined}><span>{name}</span></li>)}</ol>
      <div className="guide-now" role="status">
        <AnimatePresence mode="wait" initial={false}>
          <motion.p key={lead} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: EASE }}>
            <strong>{lead}</strong> {words}{link && <> <button type="button" onClick={link[1]}>{link[0]}</button></>}
          </motion.p>
        </AnimatePresence>
      </div>
    </section>
  );
}
