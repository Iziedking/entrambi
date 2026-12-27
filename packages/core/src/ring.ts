// A release on Stellar makes the farmer's phone ring. The event only starts the
// call. What the farmer hears is read from Stellar again.
import type { Desk } from "./desk.ts";
import { UNKNOWN } from "./status.ts";
import type { DealRecord } from "./store.ts";

export interface ReleaseEvent { eventId: string; dealId: string; ledger: number }
export type FetchReleases = (cursor: string | undefined) => Promise<{ events: ReleaseEvent[]; cursor: string }>;
const REMEMBER = 1000;

export class Ringer {
  readonly #desk: Desk;
  readonly #fetch: FetchReleases;
  readonly #ring: (deal: DealRecord, say: string) => void | Promise<void>;
  constructor(desk: Desk, fetch: FetchReleases, ring: (deal: DealRecord, say: string) => void | Promise<void>) {
    this.#desk = desk;
    this.#fetch = fetch;
    this.#ring = ring;
  }

  /** Reads new events once. If a release cannot be confirmed, the next poll reads it again. */
  async poll(): Promise<void> {
    const { store } = this.#desk;
    const page = await this.#fetch(store.state.cursor);
    for (const e of page.events) {
      if (store.state.seen.includes(e.eventId)) continue;
      const deal = store.byId(e.dealId);
      if (deal && !deal.rang) {
        store.update(deal, { lastLedger: e.ledger });
        const answer = await this.#desk.status(deal);
        if (answer === UNKNOWN) return; // the cursor stays where it was
        if (answer.unload) {
          store.update(deal, { rang: true });
          await this.#ring(deal, answer.say);
        }
      }
      store.state.seen = [...store.state.seen, e.eventId].slice(-REMEMBER);
      store.save();
    }
    store.state.cursor = page.cursor;
    store.save();
  }
}
