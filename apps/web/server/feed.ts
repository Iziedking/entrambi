// Reads events from Stellar once and shares them, so that many visitors do not
// each ask the public server.
export interface Page<T> { events: T[]; cursor: string }
export type Fetch<T> = (cursor: string | undefined) => Promise<Page<T>>;
const KEEP = 1000;

export class Feed<T> {
  readonly #open: () => Promise<Fetch<T>>;
  readonly #tooOld: (e: unknown) => boolean;
  #fetch: Fetch<T> | undefined;
  #cursor: string | undefined;
  #events: T[] = [];
  /** How many old events were let go. */
  #gone = 0;

  /** `open` starts reading from now. The public server forgets old events, and `tooOld` knows its answer when our place is gone. */
  constructor(open: () => Promise<Fetch<T>>, tooOld: (e: unknown) => boolean) {
    this.#open = open;
    this.#tooOld = tooOld;
  }

  async pull(): Promise<void> {
    this.#fetch ??= await this.#open();
    let page: Page<T>;
    try {
      page = await this.#fetch(this.#cursor);
    } catch (e) {
      if (!this.#tooOld(e)) throw e;
      this.#fetch = undefined;
      this.#cursor = undefined;
      this.#fetch = await this.#open();
      page = await this.#fetch(undefined);
    }
    this.#cursor = page.cursor;
    this.#events.push(...page.events);
    const extra = this.#events.length - KEEP;
    if (extra > 0) { this.#events = this.#events.slice(extra); this.#gone += extra; }
  }

  /** A reader that starts now and keeps its own place. */
  reader(): Fetch<T> {
    const start = this.#gone + this.#events.length;
    return async (cursor) => ({
      events: this.#events.slice(Math.max(0, (cursor === undefined ? start : Number(cursor)) - this.#gone)),
      cursor: String(this.#gone + this.#events.length),
    });
  }
}
