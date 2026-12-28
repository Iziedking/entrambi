import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Check as Tick, Lock, LockOpen, Undo2, X } from "lucide-react";
import type { Payment } from "../api.ts";
import { EASE } from "../app/state.ts";

const LOOK = {
  waiting: { title: "No money locked", icon: LockOpen }, locked: { title: "Money locked", icon: Lock }, paid: { title: "Paid", icon: Tick },
  returned: { title: "Money returned", icon: Undo2 }, unknown: { title: "Cannot check now", icon: LockOpen },
} as const;

/** What the same state means for the person who pays. */
const BUYER: Partial<Record<Payment["status"], string>> = { waiting: "Nothing has been paid yet.", locked: "It waits in the contract until the buyer releases it.", paid: "The seller has the money.", returned: "The money is back with the buyer." };

/** The one answer the seller needs, in words that come from Stellar's state. */
export function Check({ payment, buyer = false }: { payment: Payment; buyer?: boolean }) {
  const { title, icon: Icon } = LOOK[payment.status];
  // The title already says the first sentence.
  const say = (buyer && BUYER[payment.status]) || payment.message.replace(/^(No money yet|The money is locked|Paid|We cannot check right now)\. /, "");
  return (
    <div className={`check ${payment.status}`} role="status">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={payment.status + payment.message} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.25, ease: EASE }}>
          <Icon aria-hidden="true" />
          <p className="check-title">{title}</p>
          <p>{say}</p>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Every transaction, with a link to Stellar's own record. */
export function Proof({ payment }: { payment: Payment }) {
  if (payment.transactions.length === 0) return null;
  return (
    <ul className="proof">
      {payment.transactions.map((t) => (
        <motion.li key={t.link} className={t.result} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: EASE }}>
          <a href={t.link} target="_blank" rel="noreferrer">
            <span className="proof-mark">{t.result === "done" ? <Tick aria-hidden="true" /> : <X aria-hidden="true" />}{t.result === "done" ? "Done" : "Refused"}</span>
            <span>{t.what}{t.why && <small>{t.why}</small>}</span>
            <ArrowUpRight aria-hidden="true" />
          </a>
        </motion.li>
      ))}
    </ul>
  );
}
