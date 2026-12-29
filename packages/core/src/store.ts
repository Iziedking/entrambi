// What our server remembers about each deal. The money and its state live on
// Stellar. With a path, every change is written to that file at once.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { emptyBank, type BankState } from "./bank.ts";
import type { Terms } from "./deal.ts";

export interface PageCode { hash: string; until: number; tries: number }

export interface DealRecord {
  /** The six digits people say to each other. */
  number: string;
  /** The deal's ID in the contract. */
  id: string;
  terms: Terms;
  salt: string;
  payoutId: string;
  refundAfter: number;
  /** The newest ledger this deal was seen in. Older answers are refused. */
  lastLedger: number;
  /** Set once the trader has said the same deal. */
  traderTerms?: Terms;
  /** One-use codes for the trader's page. Only their fingerprints are kept. */
  pages?: PageCode[];
  /** Set before the farmer's phone rings, so it rings at most once. */
  rang?: boolean;
  /** Missing means test naira. */
  currency?: "USDC";
  /** The seller's own Stellar account. Missing means our practice account. */
  payout?: string;
}
export interface State { deals: DealRecord[]; cursor?: string; seen: string[]; bank: BankState }

export class Store {
  readonly state: State;
  readonly #path: string | undefined;
  constructor(path?: string) {
    this.#path = path;
    let saved: State | undefined;
    if (path) {
      try {
        saved = JSON.parse(readFileSync(path, "utf8")) as State;
      } catch (e) {
        // A missing file is a first start. A damaged one must not be replaced.
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    }
    this.state = saved ?? { deals: [], seen: [], bank: emptyBank() };
  }

  save = () => {
    if (!this.#path) return;
    writeFileSync(`${this.#path}.new`, JSON.stringify(this.state), { mode: 0o600 });
    renameSync(`${this.#path}.new`, this.#path);
  };

  add(deal: DealRecord) {
    this.state.deals.push(deal);
    this.save();
  }
  byNumber = (number: string) => this.state.deals.find((d) => d.number === number);
  byId = (id: string) => this.state.deals.find((d) => d.id === id);

  update(deal: DealRecord, change: Partial<Pick<DealRecord, "lastLedger" | "traderTerms" | "rang" | "pages">>) {
    Object.assign(deal, change, { lastLedger: Math.max(deal.lastLedger, change.lastLedger ?? 0) });
    this.save();
  }
}
