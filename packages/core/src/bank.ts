// SIMULATED BANK. No real bank is involved and no real account is accepted.
import { randomBytes } from "node:crypto";

const NAMES = ["Ngozi Adamu", "Bala Okoro", "Funke Ibrahim", "Musa Eze", "Amina Bassey"];

export interface BankState {
  /** Payout number to practice account. */
  payouts: Record<string, string>;
  /** Stellar event ID to the credit it caused. */
  credits: Record<string, { account: string; amount: string }>;
}
export const emptyBank = (): BankState => ({ payouts: {}, credits: {} });

export class SimulatedBank {
  readonly #state: BankState;
  readonly #save: () => void;
  constructor(state: BankState = emptyBank(), save: () => void = () => {}) {
    this.#state = state;
    this.#save = save;
  }

  /** Practice accounts are seven zeros and three digits. The names are made up. */
  lookup(account: string): { name: string } | null {
    return /^0{7}\d{3}$/.test(account) ? { name: NAMES[Number(account) % NAMES.length]! } : null;
  }

  /** A random number that stands for this farmer's account on Stellar. */
  reserve(account: string): bigint {
    if (!this.lookup(account)) throw new Error("not a practice account");
    let id: bigint;
    do id = BigInt(`0x${randomBytes(6).toString("hex")}`); while (id === 0n || String(id) in this.#state.payouts);
    this.#state.payouts[String(id)] = account;
    this.#save();
    return id;
  }

  /** Credits a payment seen on Stellar once, however often it is reported. */
  credit(eventId: string, payoutId: bigint, amount: bigint): boolean {
    const account = this.#state.payouts[String(payoutId)];
    if (!account || eventId in this.#state.credits) return false;
    this.#state.credits[eventId] = { account, amount: String(amount) };
    this.#save();
    return true;
  }

  balance(account: string): bigint {
    return Object.values(this.#state.credits).filter((c) => c.account === account).reduce((sum, c) => sum + BigInt(c.amount), 0n);
  }
}
