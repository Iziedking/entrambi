// The phone call, one step at a time. A real phone, the browser phone and the
// demo all use this. Input is what was heard or typed; output is what to say.
import { FIELDS, total, type Field, type Terms } from "./deal.ts";
import type { Desk } from "./desk.ts";
import { GOODS, UNITS } from "./dial.ts";
import { spokenAgain, spokenDigits, spokenMenu, spokenYesNo } from "./keys.ts";
import { digits, many, money, readBack, sayField } from "./speech.ts";
import { CAREFUL } from "./status.ts";
import type { DealRecord } from "./store.ts";
import { MAX_DAYS_AHEAD, accept, normal, oneDate, oneNumber, parse, shortName, tidy } from "./words.ts";

export interface Input { speech?: string; keys?: string }
export interface Reply {
  /** Number of replies so far. The next input must carry it. */
  step: number;
  say: string;
  /** "wait" means: say it, pause, then ask again with no input. */
  expect: "speech" | "keys" | "either" | "wait" | "end";
  /** How many keys to collect. The same numbers, yes or no can also be said. */
  keys?: number;
  /** The last answer was not understood, so a phone line can listen in another way. */
  again?: true;
  /** The part of the deal that this question is about. */
  about?: Field;
}
type Next = Omit<Reply, "step">;

/** Turns speech into fields. The answer is not trusted: `accept` checks it. */
export type Understand = (speech: string, today: string) => Promise<string>;

/** Told about each comparison, so that a demo can show both versions. A real line must not log it. */
export type OnCompare = (deal: DealRecord, said: Terms, wrong: Field[]) => void;

type Stage = "start" | "number" | "menu" | "deal" | "thinking" | "ask" | "confirm" | "bank" | "bankConfirm" | "recording" | "differs";

interface Session {
  /** Whoever is calling, such as a phone number. Used only to count failed tries. */
  caller: string;
  step: number;
  stage: Stage;
  touched: number;
  last: Reply | null;
  farmer: boolean;
  deal?: DealRecord;
  draft: Partial<Terms>;
  missing: Field[];
  odd: number[];
  /** An amount that may be the price for one, so that a yes is enough. */
  price?: number;
  account?: string;
  /** Few turns are left, so the read-back and the account share one. */
  short?: boolean;
  misses: number;
  compares: number;
  heard?: string;
  job?: Promise<{ ok: true; value: unknown } | { ok: false }>;
}

const FORGET_MS = 15 * 60 * 1000;
const MAX_SPEECH = 600;
const RIGHT = "Press 1 or say yes if right. Press 2 or say no to change it.", MENU = "Press 1 to check the money. Press 2 if you are the trader. Or say check, or trader.";
const SAY_DEAL = "Say what it is, how many, the price for one, and the delivery day.";

/** Practice accounts start with these. The caller gives only the last three numbers. */
const PRACTICE = "0000000";

/** Replies still needed after a question: read back with account, name, wait, number. With room, the account gets its own. */
const AFTER_QUESTION = { farmer: 4, trader: 2 };

const lagosDay = (ms: number) => new Date(ms + 3600_000).toISOString().slice(0, 10);

export class CallLine {
  readonly #desk: Desk;
  readonly #understand: Understand;
  readonly #maxSteps: number;
  readonly #replyMs: number;
  readonly #clock: () => number;
  readonly #onError: (e: unknown) => void;
  readonly #onDeal: (deal: DealRecord) => void;
  readonly #onCompare: OnCompare;
  readonly #sessions = new Map<string, Session>();
  readonly #queue = new Map<string, Promise<unknown>>();

  /** `maxSteps` is 10 on a Twilio trial. `replyMs` must stay under its 5 seconds. */
  constructor(o: { desk: Desk; understand: Understand; maxSteps?: number; replyMs?: number; clock?: () => number; onError?: (e: unknown) => void; onDeal?: (deal: DealRecord) => void; onCompare?: OnCompare }) {
    this.#desk = o.desk;
    this.#understand = o.understand;
    this.#maxSteps = o.maxSteps ?? 10;
    this.#replyMs = o.replyMs ?? 3500;
    this.#clock = o.clock ?? Date.now;
    this.#onError = o.onError ?? (() => {});
    this.#onDeal = o.onDeal ?? (() => {});
    this.#onCompare = o.onCompare ?? (() => {});
  }

  /**
   * One step. The same step sent twice gets the same reply and does nothing new.
   * With `resume`, a new call carries on from this caller's last one if the line dropped.
   * Use it only when the caller's number cannot be faked, because it reads their deal out.
   */
  handle(callId: string, step: number, input: Input = {}, caller = callId, resume = false): Promise<Reply> {
    const before = this.#queue.get(callId) ?? Promise.resolve();
    const now = before.then(() => this.#handle(callId, step, input, caller, resume));
    const settled = now.catch(() => {}).then(() => { if (this.#queue.get(callId) === settled) this.#queue.delete(callId); });
    this.#queue.set(callId, settled);
    return now;
  }

  async #handle(callId: string, step: number, input: Input, caller: string, resume: boolean): Promise<Reply> {
    const now = this.#clock();
    for (const [id, old] of this.#sessions) if (now - old.touched > FORGET_MS) this.#sessions.delete(id);

    let s = this.#sessions.get(callId), carryOn: Next | undefined;
    if (!s) {
      if (step !== 0) return { step: step + 1, say: `This call was cut off on our side. ${CAREFUL} Please call again.`, expect: "end" };
      s = { caller, step: 0, stage: "start", touched: now, last: null, farmer: true, draft: {}, missing: [], odd: [], misses: 0, compares: 0 };
      if (resume) carryOn = this.#carryOn(s);
      this.#sessions.set(callId, s);
    }
    if (s.last && (step !== s.step || s.last.expect === "end")) return s.last;
    s.touched = now;

    let next: Next;
    if (!s.last) {
      next = carryOn ?? {
        say: `This is Entrambi, a test with test money. A computer turns your words into text. To sell, ${SAY_DEAL.toLowerCase()} If you have a deal number, type it.`,
        expect: "either", keys: 6,
      };
    } else {
      try {
        next = await this.#next(s, { speech: input.speech && tidy(input.speech.trim().slice(0, MAX_SPEECH)), keys: input.keys?.replace(/\D/g, "") });
      } catch (e) {
        this.#onError(e);
        next = end(`Something went wrong on our side. ${CAREFUL} Please call again.`);
      }
    }
    if (s.step + 1 >= this.#maxSteps && next.expect !== "end") next = end(`This call has reached its limit. ${CAREFUL} Please call again.`);
    s.step += 1;
    s.last = { step: s.step, ...next };
    if (next.expect === "end") { // forget what was said and typed
      s.draft = {};
      delete s.account; delete s.heard; delete s.job; delete s.deal;
    }
    return s.last;
  }

  /**
   * Takes over what a farmer had already said on a call that dropped. It never waits,
   * because the first answer of a call also needs time to ask Twilio about it.
   * A trader starts again, so that a farmer's deal is never read out to one.
   */
  #carryOn(s: Session): Next | undefined {
    const [id, old] = [...this.#sessions].findLast(([, o]) => o.caller === s.caller) ?? [];
    if (!id || !old?.farmer || old.last?.expect === "end") return;
    const again = (next: Next): Next => ({ ...next, say: `This is Entrambi again. We carry on from where the line dropped. ${next.say}` });
    const take = () => {
      this.#sessions.delete(id);
      Object.assign(s, { stage: old.stage, draft: { ...old.draft }, missing: old.missing, odd: old.odd, price: old.price, account: old.account, heard: old.heard, job: old.job });
    };
    switch (old.stage) {
      case "thinking": case "recording":
        take();
        return again({ say: "One moment.", expect: "wait" });
      case "ask":
        take();
        return again(this.#askNext(s));
      case "confirm": case "bank": case "bankConfirm":
        take();
        s.stage = "confirm";
        s.short = true;
        return again({ say: this.#readBackShort(s), expect: "keys", keys: 3 });
    }
  }

  async #next(s: Session, { speech, keys }: Input): Promise<Next> {
    const words = speech ?? "", yes = keys || spokenYesNo(words);
    switch (s.stage) {
      case "start":
        if (keys && keys.length < 6) return this.#miss(s, `A deal number has six numbers. Type all six, or say your deal. ${SAY_DEAL}`, "either", 6);
        if (keys || spokenDigits(words, 6)) return this.#findDeal(s, keys || spokenDigits(words, 6)!);
        return speech ? this.#hear(s, speech) : this.#miss(s, `I did not hear you. ${SAY_DEAL} Or type a deal number.`, "either", 6);
      case "number":
        return this.#findDeal(s, keys || (spokenDigits(words, 6) ?? ""));
      case "menu": {
        const pick = keys || spokenMenu(words);
        if (pick === "1") return end((await this.#desk.status(s.deal!, this.#clock() / 1000)).say);
        if (pick === "2") {
          const stop = await this.#cannotLock(s.deal!);
          if (stop) return stop;
          s.farmer = false;
          return this.#sayDeal(s, `Say the deal you agreed, in your own words. ${SAY_DEAL}`);
        }
        return this.#miss(s, MENU, "keys", 1);
      }
      case "deal":
        return speech ? this.#hear(s, speech) : this.#miss(s, `I did not hear you. ${SAY_DEAL}`, "speech");
      case "thinking":
        return this.#understood(s);
      case "ask":
        return this.#answer(s, speech, keys);
      case "confirm":
        if (s.short && this.#account(s, keys, words)) return this.#askName(s); // first, because "one zero one" is not a yes
        if (yes === "1") return s.farmer ? this.#askAccount(s, "") : this.#compare(s);
        if (yes === "2") return this.#sayDeal(s, `Say the whole deal again. ${SAY_DEAL}`);
        return s.short ? this.#miss(s, this.#readBackShort(s), "keys", 3) : this.#miss(s, `${readBack(s.draft as Terms)} ${RIGHT}`, "keys", 1);
      case "bank":
        if (!this.#account(s, keys, words)) return this.#miss(s, "That is not a practice account. Say or type any three numbers.", "keys", 3);
        return this.#askName(s);
      case "bankConfirm":
        if (yes === "2") return this.#askAccount(s, "");
        if (yes !== "1") return this.#miss(s, `Is the name right? ${RIGHT}`, "keys", 1);
        s.stage = "recording";
        s.job = this.#settle(this.#desk.openDeal(s.draft as Terms, s.account!));
        return this.#recorded(s);
      case "recording":
        return this.#recorded(s);
      case "differs":
        if ((keys || spokenAgain(words)) === "1") return this.#sayDeal(s, `Say the deal again. ${SAY_DEAL}`);
        return this.#miss(s, "Press 1 to say your deal again, or say again. Or hang up and talk to the farmer.", "keys", 1);
    }
  }

  #miss(s: Session, say: string, expect: Reply["expect"], keys?: number): Next {
    s.misses += 1;
    if (s.misses >= 3) return end(`I still cannot get that. ${CAREFUL} Please call again.`);
    return { say, expect, ...(keys ? { keys } : {}), again: true };
  }

  #findDeal(s: Session, keys: string): Next {
    const now = this.#clock(), { limits, store } = this.#desk;
    if (limits.blocked(s.caller, now)) return end(TOO_MANY);
    const deal = store.byNumber(keys);
    s.stage = "number";
    if (!deal) {
      if (keys) limits.fail(s.caller, now);
      return this.#miss(s, `I do not know that number. ${CAREFUL} Type the six numbers again.`, "keys", 6);
    }
    s.deal = deal;
    s.stage = "menu";
    return { say: MENU, expect: "keys", keys: 1 };
  }

  #sayDeal(s: Session, say: string): Next {
    s.stage = "deal";
    s.draft = {};
    s.missing = [];
    return { say, expect: "speech" };
  }

  // --- understanding the deal

  #hear(s: Session, speech: string): Promise<Next> {
    s.heard = speech;
    const today = lagosDay(this.#clock());
    const ask = async () => parse(await this.#understand(speech, today));
    s.job = this.#settle(ask().then((r) => r ?? ask())); // one more try if the answer is not readable
    return this.#understood(s);
  }

  async #understood(s: Session): Promise<Next> {
    const done = await this.#wait(s);
    if (!done) { s.stage = "thinking"; return { say: "One moment.", expect: "wait" }; }
    s.stage = "deal";
    if (!done.ok || !done.value) { // the AI is no help, so ask for each part
      Object.assign(s, { draft: {}, missing: [...FIELDS], odd: [], price: undefined, misses: 0 });
      const next = this.#askNext(s);
      return next.expect === "end" ? next : { ...next, say: `I could not work that out. ${next.say}`, again: true };
    }
    const { deal, ask, odd, price } = accept(s.heard!, done.value as Record<string, unknown>, lagosDay(this.#clock()));
    Object.assign(s, { draft: deal, missing: ask, odd, price, misses: 0 });
    return this.#askNext(s);
  }

  #askNext(s: Session): Next {
    const field = toAsk(s);
    if (!field) {
      s.stage = "confirm";
      try { total(s.draft as Terms); } catch {
        s.missing = ["quantity", "unitPrice"];
        return this.#askNext(s);
      }
      // Account, name, wait and number must still fit after this, with one to spare.
      s.short = s.farmer && s.step + 5 >= this.#maxSteps;
      if (s.short) return { say: this.#readBackShort(s), expect: "keys", keys: 3 };
      return { say: `${readBack(s.draft as Terms)} ${RIGHT}`, expect: "keys", keys: 1 };
    }
    // Never start questions that this call has no room to finish.
    const after = (s.farmer ? AFTER_QUESTION.farmer : AFTER_QUESTION.trader) + s.missing.length - (bothMissing(s) ? 2 : 1);
    if (s.step + 1 + after > this.#maxSteps) {
      return end(`I need to ask more than this call allows. ${CAREFUL} Please call again. ${SAY_DEAL}`);
    }
    s.stage = "ask";
    const keys = field === "item" || field === "unit" ? 1 : field === "deliverBy" ? 4 : undefined;
    return { say: question(field, s), expect: "either", about: field, ...(keys ? { keys } : {}) };
  }

  #answer(s: Session, speech: string | undefined, keys: string | undefined): Next {
    const field = toAsk(s)!, today = lagosDay(this.#clock());
    let ok = false;
    if (field === "unitPrice" && s.price) { // a new number comes first, because "one bag" is not a yes
      const n = keys ? null : oneNumber(speech ?? "", field), yes = keys || spokenYesNo(speech ?? "");
      if (n || yes === "1") { s.draft.unitPrice = n ?? s.price; ok = true; }
      else if (yes === "2") { delete s.price; s.odd = []; return this.#askNext(s); }
    } else if (field === "quantity" || field === "unitPrice") {
      const typed = keys && Number.isSafeInteger(Number(keys)) && Number(keys) > 0 ? Number(keys) : null;
      const n = keys ? typed : oneNumber(speech ?? "", field);
      if (n) { s.draft[field] = n; ok = true; }
    } else if (field === "deliverBy") {
      const date = oneDate(keys ? spoken(keys) : (speech ?? ""), today);
      if (date) { s.draft.deliverBy = date; ok = true; }
    } else if (bothMissing(s)) {
      const said = keys ? SOLD[Number(keys) - 1] : goodsAndUnit(speech ?? "");
      if (said) { Object.assign(s.draft, said); ok = true; }
    } else {
      const name = keys ? (field === "item" ? GOODS : UNITS)[Number(keys) - 1] : shortName(speech ?? "");
      if (name) { s.draft[field] = name; ok = true; }
    }
    if (ok) { s.misses = 0; s.missing = s.missing.filter((f) => s.draft[f] === undefined); return this.#askNext(s); }
    const again = this.#askNext(s);
    return again.expect === "end" ? again : { ...this.#miss(s, `I did not get that. ${again.say}`, again.expect, again.keys), about: field };
  }

  // --- the farmer: record the deal

  /** Reads the deal back and asks for the account in one turn. Giving the account says that the deal is right. */
  #readBackShort = (s: Session) => `${readBack(s.draft as Terms)} To change it, say no. If it is right, say or type any three numbers for the practice bank. Do not give a real account.`;

  #account(s: Session, keys: string | undefined, words: string): boolean {
    const given = keys || (spokenDigits(words, 3) ?? ""), account = given.length === 3 ? PRACTICE + given : given;
    if (!this.#desk.bank.lookup(account)) return false;
    s.account = account;
    return true;
  }

  #askName(s: Session): Next {
    s.stage = "bankConfirm";
    return { say: `The practice bank shows ${this.#desk.bank.lookup(s.account!)!.name}, ending ${digits(s.account!.slice(-3))}. ${RIGHT}`, expect: "keys", keys: 1 };
  }

  #askAccount(s: Session, before: string): Next {
    s.stage = "bank";
    return { say: `${before}This test uses a practice bank. Do not give a real account. Say or type any three numbers.`, expect: "keys", keys: 3 };
  }

  async #recorded(s: Session): Promise<Next> {
    const done = await this.#wait(s);
    if (!done) return { say: "One moment. I am writing your deal on Stellar.", expect: "wait" };
    if (!done.ok) return end(`I could not record your deal. ${CAREFUL} Please call again.`);
    const deal = done.value as DealRecord, number = digits(deal.number);
    this.#onDeal(deal);
    return end(`Your deal number is ${number}. Again, ${number}. Give it only to the trader. Do not load until you call and hear that the money is locked.`);
  }

  // --- the trader: say the same deal, without hearing the farmer's version

  /** What to say if this deal can no longer be locked, or null if it can. */
  async #cannotLock(deal: DealRecord): Promise<Next | null> {
    const state = await this.#desk.state(deal, this.#clock() / 1000);
    return state === "Open" ? null : closed(state);
  }

  async #compare(s: Session): Promise<Next> {
    const deal = s.deal!, mine = s.draft as Terms;
    const found = await this.#desk.compare(deal, mine, s.caller, this.#clock(), (wrong) => this.#onCompare(deal, mine, wrong));
    switch (found.is) {
      case "blocked": return end(TOO_MANY);
      case "closed": return closed(found.state);
      case "unknown": return end("That does not sound like the same deal. Check the number with the farmer. This call locks no money.");
      case "same": {
        const code = digits(found.code);
        return end(`You both said the same deal. Your page code is ${code}. Again, ${code}. Tell nobody. Within 30 minutes, open the Entrambi page, type the deal number and this code, and lock the money there. This call does not lock it.`);
      }
      case "different": {
        s.compares += 1;
        const said = found.wrong.map((f) => `You said ${sayField(f, mine)}. The farmer said ${sayField(f, deal.terms)}.`).join(" ");
        if (s.compares >= 3) return end(`That is different. ${said} This call locks no money. Talk to the farmer, then call again.`);
        s.stage = "differs";
        return {
          say: `That is different. ${said} This call locks no money. Press 1 to say your deal again, or say again. If the farmer's version is wrong, the farmer must call again for a new number.`,
          expect: "keys", keys: 1,
        };
      }
    }
  }

  #settle(work: Promise<unknown>) {
    return work.then((value) => ({ ok: true as const, value }), (e: unknown) => { this.#onError(e); return { ok: false as const }; });
  }

  /** The job's result, or null if it is not ready within one reply. */
  async #wait(s: Session) {
    let timer: NodeJS.Timeout;
    const late = new Promise<null>((yes) => { timer = setTimeout(() => yes(null), this.#replyMs); });
    return Promise.race([s.job!, late]).finally(() => clearTimeout(timer));
  }
}

const TOO_MANY = `There were too many tries from this phone. ${CAREFUL} Please call again in an hour.`;
const end = (say: string): Next => ({ say, expect: "end" });

function closed(state: "Locked" | "Released" | "Refunded" | null): Next {
  switch (state) {
    case "Locked": return end("The money for this deal is already locked. You do not need to lock it again.");
    case "Released": return end("This deal has already been paid. Do not pay again.");
    case "Refunded": return end("The money for this deal went back to the trader. For a new sale, the farmer must call for a new number.");
    default: return end("I cannot check right now. Do not send any money. Please call again.");
  }
}

const MONTH = "January February March April May June July August September October November December".split(" ");
/** Typed day and month, such as 3012, as words. */
const spoken = (keys: string) => (keys.length === 4 ? `${Number(keys.slice(0, 2))} ${MONTH[Number(keys.slice(2)) - 1] ?? ""}` : "");

/** What a farmer most often sells, each with its usual unit, so that one key answers two questions. */
const SOLD = GOODS.map((item) => ({ item, unit: item === "yam" ? "tuber" : item === "tomato" ? "basket" : "bag" }));
/** The unit comes before the number, so that the question can be "How many bags?" */
const toAsk = ({ missing }: Session): Field | undefined => (missing[0] === "quantity" && missing.includes("unit") ? "unit" : missing[0]);
const bothMissing = (s: Session) => s.missing.includes("item") && s.missing.includes("unit");
const menu = (names: readonly string[]) => names.map((n, i) => `${i ? "" : "Press "}${i + 1} for ${n}`).join(", ");

/** "baskets of pepper" as both parts, or "pepper" as the produce alone. */
function goodsAndUnit(speech: string): Partial<Terms> | null {
  const name = shortName(speech);
  if (!name) return null;
  const parts = name.split(" "), unit = UNITS.find((u) => parts.some((w) => normal(w) === u)), item = parts.filter((w) => normal(w) !== unit).join(" ");
  return item ? { item, ...(unit ? { unit } : {}) } : null;
}

function question(field: Field, s: Session): string {
  const unit = s.draft.unit;
  switch (field) {
    case "item": return `What are you selling? ${bothMissing(s) ? menu(SOLD.map((x) => `${many(2, x.unit)} of ${x.item}`)) : menu(GOODS)}. Or say it.`;
    case "quantity": return `How many ${unit ? many(2, unit) : "in all"}? Say it, or type it and press hash.`;
    case "unit": return `How is ${s.draft.item ?? "it"} sold? ${menu(UNITS)}. Or say it.`;
    case "unitPrice": {
      if (s.price) return `I heard ${money(s.price)}. Is that the price for one ${unit ?? "of them"}? Press 1 or say yes. Press 2 or say no. Or say the right price.`;
      const odd = s.odd.length > 0 ? `I also heard ${s.odd.map(money).join(" and ")}, and it does not fit. ` : "";
      return `${odd}What is the price for one ${unit ?? "of them"}, in naira? Say it, or type it and press hash.`;
    }
    case "deliverBy": return `Which day will it be delivered? It must be within ${MAX_DAYS_AHEAD} days. Say the day and the month, or type them, like 3 0 1 2.`;
  }
}
