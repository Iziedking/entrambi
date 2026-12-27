// What a farmer hears on a status call. Fixed words, no AI.
// Farmers call twice: before loading, and again at the trader's gate. So every
// answer except "Paid" must also stop them from unloading.
// The refund opens 48 hours after the delivery day ends. Loading is safe only
// while those 48 hours are still ahead: time to drive, check the goods and approve.
export const MARGIN_SECONDS = 48 * 60 * 60;
export const STATE = ["Open", "Locked", "Released", "Refunded"] as const;

/** A deal as the contract returns it. */
export interface OnChain {
  state: number;
  refund_after: bigint;
  amount: bigint;
  buyer?: string | null;
  payout: string;
  payout_id: bigint;
  terms_hash: Uint8Array;
}
export interface Answer { load: boolean; unload: boolean; say: string }

/** End of the delivery day in Lagos (UTC+1, no clock changes) plus 48 hours. */
export const refundAfter = (deliverBy: string) => Date.parse(`${deliverBy}T23:59:59+01:00`) / 1000 + 1 + MARGIN_SECONDS;

/** "after Friday 1 January" for a midnight deadline, else "from <day> at <time>". */
export function sayWhen(seconds: number): string {
  const say = (s: number, more?: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "long", day: "numeric", month: "long", ...more })
      .format(new Date(s * 1000)).replace(",", "");
  const midnight = (seconds + 3600) % 86400 === 0;
  return midnight ? `after ${say(seconds - 1)}` : `from ${say(seconds, { hour: "numeric", minute: "2-digit", hour12: true })}`;
}

/** For every moment when we cannot be sure. */
export const CAREFUL = "Do not load, and do not unload.";
export const UNKNOWN: Answer = { load: false, unload: false, say: `I cannot check right now. ${CAREFUL}` };

/** `now` is Stellar's own time, in seconds. */
export function statusAnswer(deal: Pick<OnChain, "state" | "refund_after"> | null, now: number): Answer {
  if (!deal || !Number.isFinite(now)) return UNKNOWN;
  const deadline = Number(deal.refund_after);
  switch (STATE[deal.state]) {
    case "Open":
      return { load: false, unload: false, say: `No money yet. ${CAREFUL}` };
    case "Locked":
      if (now >= deadline) {
        return { load: false, unload: false, say: "Do not load. The deadline has passed, so the money can go back to the trader at any moment. Do not unload before you hear paid." };
      }
      if (deadline - now < MARGIN_SECONDS) {
        return { load: false, unload: false, say: `Do not load. The money is locked, but it can go back to the trader ${sayWhen(deadline)}. That is too close. Do not unload before you hear paid.` };
      }
      return { load: true, unload: false, say: `The money is locked. You can load. It can go back to the trader ${sayWhen(deadline)}. Do not unload before you hear paid.` };
    case "Released":
      return { load: false, unload: true, say: "Paid. You can unload. This is a test, and the bank is simulated." };
    case "Refunded":
      return { load: false, unload: false, say: "Refunded. Do not deliver." };
    default:
      return UNKNOWN;
  }
}
