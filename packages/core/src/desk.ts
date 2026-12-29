// Our server's work on a deal: record it, answer a status call, name the trader.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { SimulatedBank } from "./bank.ts";
import { amountOf, differences, termsHash, type Field, type Terms } from "./deal.ts";
import { Limiter } from "./limit.ts";
import { refundAfter, STATE, statusAnswer, UNKNOWN, type Answer, type OnChain } from "./status.ts";
import type { DealRecord, PageCode, Store } from "./store.ts";

/** What the desk needs from Stellar. */
export interface Chain {
  readonly passphrase: string;
  readonly contractId: string;
  /** `payout` is the account that a release pays. Without it, our practice account. */
  open(d: { payoutId: bigint; amount: bigint; termsHash: Uint8Array; refundAfter: number; payout?: string }): Promise<{ id: string; ledger: number }>;
  nameBuyer(id: string, wallet: string): Promise<{ ledger: number }>;
  /** Must fail if the answer comes from a ledger older than `minLedger`. */
  readDeal(id: string, minLedger: number): Promise<{ deal: OnChain; ledger: number; now: number }>;
}

const within = <T>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("too slow")), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

const PAGE_CODE_MS = 30 * 60 * 1000;
/** Wrong tries, by anyone, before a code dies. The trader can call for a new one. */
const PAGE_CODE_TRIES = 20;
const PAGE_CODES_KEPT = 5;
/** With more differences than this, it may be a stranger fishing for the deal. */
const MAX_EXPLAINED = 2;

/** What comes of comparing the trader's version with the farmer's. */
export type Compared =
  | { is: "same"; code: string }
  /** Only these lines may be told to the trader. */
  | { is: "different"; wrong: Field[] }
  /** Too different to explain anything. */
  | { is: "unknown" }
  | { is: "blocked" }
  /** The deal cannot be locked any more. Null if we could not find out. */
  | { is: "closed"; state: Exclude<(typeof STATE)[number], "Open"> | null };

export class Desk {
  /** Failed tries for each caller, shared by the phone and the page. */
  readonly limits = new Limiter();
  readonly chain: Chain;
  readonly store: Store;
  readonly bank: SimulatedBank;
  readonly #statusMs: number;
  constructor(o: { chain: Chain; store: Store; bank: SimulatedBank; statusMs?: number }) {
    this.chain = o.chain;
    this.store = o.store;
    this.bank = o.bank;
    this.#statusMs = o.statusMs ?? 4000;
  }

  /** Records the farmer's version on Stellar. Moves no money. */
  async openDeal(terms: Terms, account: string, deadline = refundAfter(terms.deliverBy), money: Pick<DealRecord, "currency" | "payout"> = {}): Promise<DealRecord> {
    const { passphrase, contractId } = this.chain;
    const salt = Uint8Array.from(randomBytes(32));
    const payoutId = this.bank.reserve(account);
    const hash = termsHash({ passphrase, contractId, terms, salt });
    const { id, ledger } = await this.chain.open({ payoutId, amount: amountOf(terms), termsHash: hash, refundAfter: deadline, ...(money.payout ? { payout: money.payout } : {}) });
    let number: string;
    do number = String(randomInt(100_000, 1_000_000)); while (this.store.byNumber(number));
    const deal: DealRecord = { number, id, terms, salt: Buffer.from(salt).toString("hex"), payoutId: String(payoutId), refundAfter: deadline, lastLedger: ledger, ...money };
    this.store.add(deal);
    return deal;
  }

  /** Reads Stellar every time. Null if the answer is late, old or missing. */
  async read(deal: DealRecord, wallClock: number): Promise<{ onChain: OnChain; now: number } | null> {
    try {
      const { deal: onChain, ledger, now } = await within(this.#statusMs, this.chain.readDeal(deal.id, deal.lastLedger));
      if (ledger < deal.lastLedger || Math.abs(wallClock - now) > 120) return null;
      this.store.update(deal, { lastLedger: ledger });
      return { onChain, now };
    } catch {
      return null;
    }
  }

  /** What the farmer hears. Any problem becomes "I cannot check right now". */
  async status(deal: DealRecord, wallClock = Date.now() / 1000): Promise<Answer> {
    const seen = await this.read(deal, wallClock);
    return seen ? statusAnswer(seen.onChain, seen.now) : UNKNOWN;
  }

  /** The deal's state on Stellar, or null if we cannot be sure. */
  async state(deal: DealRecord, wallClock = Date.now() / 1000): Promise<(typeof STATE)[number] | null> {
    return (await this.look(deal, wallClock))?.state ?? null;
  }

  /** The state and the wallet that holds the trader's side, or null if we cannot be sure. */
  async look(deal: DealRecord, wallClock = Date.now() / 1000): Promise<{ state: (typeof STATE)[number]; buyer: string | null } | null> {
    const seen = await this.read(deal, wallClock), state = seen && STATE[seen.onChain.state];
    return seen && state ? { state, buyer: seen.onChain.buyer ?? null } : null;
  }

  /**
   * The rule of the whole product: nothing can lock until the trader has said
   * the farmer's deal. A call and the app both come through here.
   */
  async compare(deal: DealRecord, mine: Terms, caller: string, now = Date.now(), tell: (wrong: Field[]) => void = () => {}): Promise<Compared> {
    if (this.limits.blocked(caller, now)) return { is: "blocked" };
    const wrong = differences(deal.terms, mine);
    tell(wrong);
    if (wrong.length > 0) {
      this.limits.fail(caller, now);
      // Someone has already said this deal correctly, so this caller may be a stranger.
      return deal.traderTerms || wrong.length > MAX_EXPLAINED ? { is: "unknown" } : { is: "different", wrong };
    }
    const state = await this.state(deal, now / 1000);
    if (state !== "Open") return { is: "closed", state };
    this.store.update(deal, { traderTerms: mine });
    return { is: "same", code: this.issuePageCode(deal, now) };
  }

  #hash = (deal: DealRecord, code: string) => createHash("sha256").update(`${deal.salt}:${deal.number}:${code}`).digest("hex");

  /** A code for the person who just said the same deal. It is spoken to them once and never logged. */
  issuePageCode(deal: DealRecord, now = Date.now()): string {
    if (!deal.traderTerms) throw new Error("the two versions do not match yet");
    const code = String(randomInt(100_000, 1_000_000));
    const live = (deal.pages ?? []).filter((p) => p.until > now);
    this.store.update(deal, { pages: [...live, { hash: this.#hash(deal, code), until: now + PAGE_CODE_MS, tries: 0 }].slice(-PAGE_CODES_KEPT) });
    return code;
  }

  /**
   * Names the only wallet that may lock. The deal number is not enough: the
   * page must also send the code. `caller` is who is asking, such as an IP address.
   */
  async nameTrader(deal: DealRecord, o: { code: string; wallet: string; caller: string }, now = Date.now()): Promise<void> {
    if (this.limits.blocked(o.caller, now)) throw new Error("too many tries");
    const live = (deal.pages ?? []).filter((p) => p.until > now && p.tries < PAGE_CODE_TRIES);
    const hash = Buffer.from(this.#hash(deal, o.code), "hex");
    const page: PageCode | undefined = live.find((p) => timingSafeEqual(Buffer.from(p.hash, "hex"), hash));
    if (!page) {
      this.limits.fail(o.caller, now);
      this.store.update(deal, { pages: live.map((p) => ({ ...p, tries: p.tries + 1 })) });
      throw new Error("that code is wrong, used or too old");
    }
    // Taken before the call to Stellar, so the same code cannot be used twice at once.
    this.store.update(deal, { pages: live.filter((p) => p !== page) });
    try {
      const { ledger } = await this.chain.nameBuyer(deal.id, o.wallet);
      this.store.update(deal, { lastLedger: ledger });
    } catch (e) {
      this.store.update(deal, { pages: [...(deal.pages ?? []), page] });
      throw e;
    }
  }
}
