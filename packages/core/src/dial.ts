// The dial code, for any phone and with no internet. Fixed menus: nothing is
// spoken and no AI is asked. Input is what was typed; output is one screen.
import { total, type Terms } from "./deal.ts";
import type { Desk } from "./desk.ts";
import type { Input, Reply } from "./call.ts";
import { many, readBack } from "./speech.ts";
import { CAREFUL } from "./status.ts";
import type { DealRecord } from "./store.ts";
import { shortName } from "./words.ts";

/** One USSD message carries 160 bytes, which is 182 letters of the basic alphabet. */
export const SCREEN = 182;
export const GOODS = ["maize", "rice", "beans", "yam", "tomato", "onion"] as const, UNITS = ["bag", "basket", "crate", "tuber"] as const;
const MOST = { quantity: 99_999, unitPrice: 9_999_999, name: 20 }, DAYS = 6, DAY = 86400_000;
const FORGET_MS = 15 * 60 * 1000, PRACTICE = "0000000";

type At = "menu" | "item" | "other" | "unit" | "quantity" | "price" | "day" | "bank" | "confirm" | "recording" | "number";
type Next = Omit<Reply, "step">;
interface Session {
  caller: string;
  step: number;
  at: At;
  touched: number;
  last: Reply | null;
  draft: Partial<Terms>;
  account?: string;
  misses: number;
  job?: Promise<DealRecord | null>;
}

const title = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const list = (names: readonly string[]) => names.map((n, i) => `${i + 1} ${n}`).join("\n");
const ask = (say: string): Next => ({ say, expect: "keys" });
const end = (say: string): Next => ({ say, expect: "end" });
/** Whole numbers only. "50,000" is the same as "50000". */
const whole = (typed: string, most: number) => {
  const plain = typed.replace(/[,\s]/g, "");
  return /^\d{1,9}$/.test(plain) && Number(plain) > 0 && Number(plain) <= most ? Number(plain) : null;
};

export class DialLine {
  readonly #desk: Desk;
  readonly #replyMs: number;
  readonly #clock: () => number;
  readonly #onError: (e: unknown) => void;
  readonly #onDeal: (deal: DealRecord) => void;
  readonly #sessions = new Map<string, Session>();
  readonly #queue = new Map<string, Promise<unknown>>();

  constructor(o: { desk: Desk; replyMs?: number; clock?: () => number; onError?: (e: unknown) => void; onDeal?: (deal: DealRecord) => void }) {
    this.#desk = o.desk;
    this.#replyMs = o.replyMs ?? 3500;
    this.#clock = o.clock ?? Date.now;
    this.#onError = o.onError ?? (() => {});
    this.#onDeal = o.onDeal ?? (() => {});
  }

  /** One screen. The same step sent twice gets the same screen and does nothing new. */
  handle(id: string, step: number, input: Input = {}, caller = id): Promise<Reply> {
    const now = (this.#queue.get(id) ?? Promise.resolve()).then(() => this.#handle(id, step, input.keys ?? "", caller));
    const settled = now.catch(() => {}).then(() => { if (this.#queue.get(id) === settled) this.#queue.delete(id); });
    this.#queue.set(id, settled);
    return now;
  }

  async #handle(id: string, step: number, raw: string, caller: string): Promise<Reply> {
    const now = this.#clock();
    for (const [old, s] of this.#sessions) if (now - s.touched > FORGET_MS) this.#sessions.delete(old);
    let s = this.#sessions.get(id);
    if (!s) {
      if (step !== 0) return { step: step + 1, ...end(`This session has ended. ${CAREFUL} Please dial again.`) };
      s = { caller, step: 0, at: "menu", touched: now, last: null, draft: {}, misses: 0 };
      this.#sessions.set(id, s);
    }
    if (s.last && (step !== s.step || s.last.expect === "end")) return s.last;
    s.touched = now;
    let next: Next;
    try {
      next = s.last ? await this.#next(s, raw.trim().slice(0, 40)) : this.#show(s, "menu");
    } catch (e) {
      this.#onError(e);
      next = end(`Something went wrong on our side. ${CAREFUL} Please dial again.`);
    }
    s.step += 1;
    s.last = { step: s.step, ...next };
    if (next.expect === "end") { s.draft = {}; delete s.account; delete s.job; }
    return s.last;
  }

  #days = () => Array.from({ length: DAYS }, (_, i) => new Date(this.#clock() + 3600_000 + (i + 1) * DAY).toISOString().slice(0, 10)); // days in Lagos
  #day = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`)).replace(",", "");

  #show(s: Session, at: At): Next {
    s.at = at;
    const unit = s.draft.unit ?? "one";
    switch (at) {
      case "menu": return ask("Entrambi (test money)\n1 Sell my harvest\n2 Is my money locked?");
      case "item": return ask(`What are you selling?\n${list([...GOODS.map(title), "Other"])}`);
      case "other": return ask("Type the name of the produce");
      case "unit": return ask(`How is it sold?\n${list(UNITS.map((u) => `By the ${u}`))}`);
      case "quantity": return ask(`How many ${many(2, unit)}?`);
      case "price": return ask(`Price for one ${unit}, in naira?`);
      case "day": return ask(`Deliver by which day?\n${list(this.#days().map(this.#day))}`);
      case "bank": return ask("Where should we pay you?\nThis is a practice bank. Type any 3 numbers. Never type a real account.");
      case "confirm": return ask(`${readBack(s.draft as Terms)}\nPay ${this.#desk.bank.lookup(s.account!)!.name}, ${s.account!.slice(-3)}\n1 Yes\n2 Start again`);
      case "number": return ask("Type your 6 number deal code");
      case "recording": return { say: "Writing your deal on Stellar. Please wait.", expect: "wait" };
    }
  }

  /** The same screen again, up to two times. */
  #again(s: Session, why: string): Next {
    s.misses += 1;
    if (s.misses >= 3) return end(`We could not read that. ${CAREFUL} Please dial again.`);
    const same = this.#show(s, s.at), say = `${why}\n${same.say}`;
    return { ...same, say: say.length <= SCREEN ? say : same.say };
  }

  #then(s: Session, change: Partial<Terms>, at: At): Next {
    Object.assign(s.draft, change);
    s.misses = 0;
    return this.#show(s, at);
  }

  async #next(s: Session, typed: string): Promise<Next> {
    const pick = /^\d$/.test(typed) ? Number(typed) - 1 : -1;
    switch (s.at) {
      case "menu":
        if (pick === 0 || pick === 1) return this.#then(s, {}, pick === 0 ? "item" : "number");
        return this.#again(s, "Type 1 or 2.");
      case "item":
        if (pick === GOODS.length) return this.#then(s, {}, "other");
        return GOODS[pick] ? this.#then(s, { item: GOODS[pick] }, "unit") : this.#again(s, "Type a number from the list.");
      case "other": {
        const name = shortName(typed);
        return name && name.length <= MOST.name && /[a-z]/i.test(name) ? this.#then(s, { item: name }, "unit") : this.#again(s, "Use a short name.");
      }
      case "unit":
        return UNITS[pick] ? this.#then(s, { unit: UNITS[pick] }, "quantity") : this.#again(s, "Type a number from the list.");
      case "quantity": {
        const n = whole(typed, MOST.quantity);
        return n ? this.#then(s, { quantity: n }, "price") : this.#again(s, "Type a whole number.");
      }
      case "price": {
        const n = whole(typed, MOST.unitPrice);
        return n ? this.#then(s, { unitPrice: n }, "day") : this.#again(s, "Type a whole number.");
      }
      case "day": {
        const day = this.#days()[pick];
        return day ? this.#then(s, { deliverBy: day }, "bank") : this.#again(s, "Type a number from the list.");
      }
      case "bank": {
        if (!/^\d{3}$/.test(typed)) return this.#again(s, "Type 3 numbers.");
        s.account = PRACTICE + typed;
        total(s.draft as Terms); // too large is an error, before anyone agrees to it
        return this.#then(s, {}, "confirm");
      }
      case "confirm":
        if (typed === "2") { s.draft = {}; return this.#then(s, {}, "item"); }
        if (typed !== "1") return this.#again(s, "Type 1 or 2.");
        s.at = "recording";
        s.job = this.#desk.openDeal(s.draft as Terms, s.account!).catch((e: unknown) => { this.#onError(e); return null; });
        return this.#recorded(s);
      case "recording":
        return this.#recorded(s);
      case "number":
        return this.#status(s, typed.replace(/\s/g, ""));
    }
  }

  async #recorded(s: Session): Promise<Next> {
    let timer: NodeJS.Timeout;
    const late = new Promise<undefined>((yes) => { timer = setTimeout(() => yes(undefined), this.#replyMs); });
    const deal = await Promise.race([s.job!, late]).finally(() => clearTimeout(timer));
    if (deal === undefined) return this.#show(s, "recording");
    if (!deal) return end(`We could not record your deal. ${CAREFUL} Please dial again.`);
    this.#onDeal(deal);
    return end(`Your deal number is ${deal.number.slice(0, 3)} ${deal.number.slice(3)}. Give it only to the trader. Do not load until you dial again and see that the money is locked.`);
  }

  /** Read from Stellar each time, in the same words as the phone call. */
  async #status(s: Session, number: string): Promise<Next> {
    const now = this.#clock(), { limits, store } = this.#desk;
    if (limits.blocked(s.caller, now)) return end(`Too many tries from this phone. ${CAREFUL} Try again in an hour.`);
    if (!/^\d{6}$/.test(number)) return this.#again(s, "A deal code has 6 numbers.");
    const deal = store.byNumber(number);
    if (deal) return end((await this.#desk.status(deal, now / 1000)).say);
    limits.fail(s.caller, now);
    return this.#again(s, "We do not know that code.");
  }
}
