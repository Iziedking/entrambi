// Example sentences with real answers from the model, saved so that the demo
// needs no key. Only the delivery date is moved, to five days from now.
import saved from "./saved-ai.json" with { type: "json" };

export interface Sample {
  deliverBy: string;
  model: string;
  recordedAt: string;
  say(who: string): string;
  /** The saved answer to one of the sentences, or null for any other words. */
  answer(heard: string): string | null;
}

export function sample(now = Date.now()): Sample {
  const day = new Date(now + 3600_000 + 5 * 86400_000); // a day in Lagos
  const deliverBy = day.toISOString().slice(0, 10);
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(day);
  const n = day.getUTCDate(), ending = n > 10 && n < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  const spoken = `${part({ weekday: "long" })} the ${n}${ending} of ${part({ month: "long" })}`;
  const lines = saved.lines.map((l) => ({ who: l.who, say: l.say.replace("{date}", spoken), reply: l.reply.replace(saved.deliverBy, deliverBy) }));
  return {
    deliverBy, model: saved.model, recordedAt: saved.recordedAt,
    say(who) {
      const line = lines.find((l) => l.who === who);
      if (!line) throw new Error(`no example for ${who}`);
      return line.say;
    },
    answer: (heard) => lines.find((l) => l.say === heard.trim())?.reply ?? null,
  };
}
