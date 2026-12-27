// Counts failed tries for each caller, never for each deal, so that nobody can
// block someone else's deal. Kept in memory only, and callers are not stored as
// phone numbers: a random key that dies with the process scrambles them.
import { createHmac, randomBytes } from "node:crypto";

export const MAX_FAILURES = 10;
const WINDOW_MS = 60 * 60 * 1000;

export class Limiter {
  readonly #key = randomBytes(32);
  readonly #failures = new Map<string, number[]>();
  #name = (caller: string) => createHmac("sha256", this.#key).update(caller).digest("base64");

  fail(caller: string, now: number) {
    for (const [name, times] of this.#failures) if (now - times.at(-1)! > WINDOW_MS) this.#failures.delete(name);
    const name = this.#name(caller);
    this.#failures.set(name, [...(this.#failures.get(name) ?? []), now].slice(-MAX_FAILURES));
  }

  blocked(caller: string, now: number): boolean {
    return (this.#failures.get(this.#name(caller)) ?? []).filter((t) => now - t <= WINDOW_MS).length >= MAX_FAILURES;
  }
}
