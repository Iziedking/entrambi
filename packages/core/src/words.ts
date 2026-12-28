// Checks what the AI returned against the caller's own words. Code decides what
// is accepted. Anything it cannot trace back to the words becomes a question.
import { FIELDS, type Field, type Terms } from "./deal.ts";

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const ORD: Record<string, number> = { first: 1, second: 2, third: 3, fifth: 5, eighth: 8, ninth: 9, twelfth: 12, twentieth: 20, thirtieth: 30 };
const DAYS = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const MONTHS = "january february march april may june july august september october november december".split(" ");

function wordValue(w: string): [number, boolean] | null {
  if (ONES.includes(w)) return [ONES.indexOf(w), false];
  if (TENS.includes(w)) return [(TENS.indexOf(w) + 2) * 10, false];
  if (w in ORD) return [ORD[w], true];
  if (/th$/.test(w) && ONES.includes(w.slice(0, -2))) return [ONES.indexOf(w.slice(0, -2)), true];
  return null;
}

const words = (text: string): string[] => text.toLowerCase().replace(/([a-z])-(?=[a-z])/g, "$1 ").replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?(?:st|nd|rd|th)?|[a-z]+|[^\sa-z\d]/g) ?? [];

/** A number that was said, with its place. `day` marks "thirtieth" or "30th". */
interface Said { value: number; day: boolean; from: number; to: number }

function scan(tokens: string[]): Said[] {
  const found: Said[] = [];
  let sum = 0, part = 0, open = false, last = 0, from = 0, to = 0;
  const close = (day = false) => { if (open) found.push({ value: sum + part, day, from, to }); sum = part = last = 0; open = false; };
  tokens.forEach((t, i) => {
    const digits = /^(\d+(?:\.\d+)?)(st|nd|rd|th)?$/.exec(t);
    if (digits) { close(); part = last = Number(digits[1]); open = true; from = to = i; if (digits[2]) close(true); return; }
    const v = wordValue(t);
    if (v) {
      const fits = open && ((last >= 20 && last < 100 && last % 10 === 0 && v[0] < 10) || last === 0);
      if (open && !fits) close();
      if (!open) from = i;
      part += v[0]; open = true; last = v[0]; to = i;
      if (v[1]) close(true);
    } else if (t === "hundred" && open) { part *= 100; last = 0; to = i; }
    else if ((t === "thousand" || t === "million" || t === "k") && open) { sum += part * (t === "million" ? 1e6 : 1e3); part = 0; last = 0; to = i; }
    else if (t === "," && open && tokens[i - 1] === "million" && wordValue(tokens[i + 1] ?? "")) { /* still one number */ }
    else if (!(t === "and" && open && wordValue(tokens[i + 1] ?? ""))) close();
  });
  close();
  return found;
}
export const numbersIn = (text: string) => scan(words(text)).map(({ value, day }) => ({ value, day }));

const PER = ["each", "per", "every", "a", "an", "one", "for"];
const TOTAL = /^(total|altogether|everything|whole|lot)$/;
const SCALE = ["hundred", "thousand", "million", "k"];
const CHANGES_PRICE = ["percent", "%", "discount", "minus", "deduct", "half"];

/**
 * The role each number was said in. A quantity stands before the unit ("ten
 * bags"). A unit price has a "for one" mark beside it ("50,000 each", "one bag
 * is 50,000"). Anything else has no role, so the call asks.
 */
function roles(tokens: string[], unit: string, item: string) {
  const at = (i: number): string => tokens[i] ?? "";
  const phrase = (p: string) => { const w = words(p).map(normal); return (i: number) => (w.length && w.every((x, k) => normal(at(i + k)) === x) ? w.length : 0); };
  const unitAt = phrase(unit), itemAt = phrase(item);
  const endsUnit = (i: number) => { const n = words(unit).length; return unitAt(i - n + 1) ? i - n + 1 : -1; };
  const money = (i: number) => ["naira", "n", "ngn", "\u20a6"].includes(at(i));
  const nums = scan(tokens);
  const quantity: number[] = [], price: { value: number; naira: boolean }[] = [], total: number[] = [], loose: number[] = [];
  const inDate = (n: Said) => n.day || [at(n.to + 1), at(n.from - 1)].some((t) => MONTHS.includes(t)) ||
    (n.value >= 2020 && n.value < 2100 && (MONTHS.includes(at(n.from - 2)) || nums.some((x) => x.day && x.to >= n.from - 3 && x.to < n.from)));
  for (const n of nums) {
    if (inDate(n)) continue;
    const said = { value: n.value, naira: money(n.to + 1) || money(n.from - 1) };
    // after: "fifty thousand naira each / per bag / for one bag"
    let i = n.to + 1;
    if (at(i) === "naira") i++;
    let after = at(i) === "each";
    for (let k = 0; !after && k < 3 && PER.includes(at(i + k)); k++) after = unitAt(i + k + 1) > 0;
    // before: "one bag is fifty thousand", "each one na 11,000" or "each bag, 70,000", but not "each bag, ten bags"
    const next = unitAt(n.to + 1) || itemAt(n.to + 1) ? 1 : (unitAt(n.to + 2) || itemAt(n.to + 2)) && /^[a-z]+$/.test(at(n.to + 1)) && !["naira", ...PER].includes(at(n.to + 1)) ? 2 : 0;
    let before = false;
    for (let k = 1; k <= 3 && !before; k++) {
      const u = n.from - k;
      if (at(u) === "," && k === 1 && !next) continue;
      if (!/^[a-z]+$/.test(at(u))) break;
      const first = endsUnit(u);
      before = (first > 0 && ["each", "per", "every", "a", "one"].includes(at(first - 1))) || (at(u) === "one" && at(u - 1) === "each");
    }
    if (!next && (n.value >= 100 || said.naira)) loose.push(n.value);
    if (after || before) { price.push(said); continue; }
    if (next) {
      const isPrice = ["for", "per", "every", "each", "at"].includes(at(n.from - 1)) ||
        (n.value === 1 && (at(n.from - 1) === "naira" || nums.some((m) => m.to === n.from - 1 || (m.from > n.to && m.from <= n.to + next + 2))));
      if (!isPrice) quantity.push(n.value);
      continue;
    }
    let a = n.from, b = n.to;
    while (a > 0 && !/[.,;?!]/.test(at(a - 1))) a--;
    while (b < tokens.length - 1 && !/[.,;?!]/.test(at(b + 1))) b++;
    if (tokens.slice(a, b + 1).some((t) => TOTAL.test(t))) total.push(n.value);
  }
  // "the price of one bag" says nothing about how many bags.
  const counts = [...new Set(quantity)].filter((v, _, all) => v !== 1 || all.length === 1);
  // A number or price word that was heard but could not be read as a plain number.
  const unread = tokens.some((t, i) => CHANGES_PRICE.includes(t) || (SCALE.includes(t) && !nums.some((n) => i >= n.from && i <= n.to))) ||
    nums.some((n, k) => k > 0 && !inDate(n) && !inDate(nums[k - 1]) && n.value !== 1 && nums[k - 1].to === n.from - 1);
  return { counts, loose, unread, dozens: tokens.includes("dozen") || tokens.includes("dozens"), quantity: counts.at(-1), unitPrice: price.at(-1)?.value, naira: price.at(-1)?.naira, total: total.at(-1) };
}

// The refund opens 48 hours after the delivery day, and the contract waits at
// most 30 days, so a delivery can be at most 27 days ahead.
export const MAX_DAYS_AHEAD = 27;

/**
 * The delivery date, or null if the words do not support it. The AI gives the
 * day and month. Code sets the year: the next time that date comes round.
 */
function traceDate(text: string, given: string, today: string): string | null {
  const m = /^\d{4}-(\d{2}-\d{2})$/.exec(given);
  if (!m) return null;
  const year = Number(today.slice(0, 4));
  const iso = `${m[1] >= today.slice(5) ? year : year + 1}-${m[1]}`;
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return null;
  const days = Math.round((d.getTime() - Date.parse(`${today}T12:00:00Z`)) / 864e5);
  if (days > MAX_DAYS_AHEAD) return null;
  const tokens = words(text), nums = scan(tokens);
  const saidDays = DAYS.filter((x) => tokens.includes(x));
  if (saidDays.length && !saidDays.includes(DAYS[d.getUTCDay()])) return null;
  const saidMonths = MONTHS.filter((x) => tokens.includes(x));
  if (saidMonths.length && !saidMonths.includes(MONTHS[d.getUTCMonth()])) return null;
  const isYear = (n: Said) => tokens[n.from].length === 4 && n.value >= 2020 && n.value < 2100;
  if (nums.some((n) => isYear(n) && n.value !== d.getUTCFullYear() && [1, 2].some((k) => MONTHS.includes(tokens[n.from - k]) || nums.some((x) => x.day && x.to === n.from - k)))) return null;
  const dates = nums.filter((n) => n.day || (!isYear(n) && (MONTHS.includes(tokens[n.to + 1]) || MONTHS.includes(tokens[n.from - 1]))));
  if (dates.length) return dates.at(-1)?.value === d.getUTCDate() ? iso : null;
  if (tokens.includes("next")) return null; // "next Friday" can mean two different weeks
  const near = (days === 0 && tokens.includes("today")) || (days === 1 && tokens.includes("tomorrow")) || (saidDays.length > 0 && days <= 7);
  return near ? iso : null;
}

export const normal = (w: unknown): string => String(w).toLowerCase().trim().replace(/(ch|sh|x|ss)es$/, "$1").replace(/oes$/, "o").replace(/s$/, "");

/** Pulls the JSON out of a reply. This model sometimes adds a stray first brace. */
export function parse(reply: string): Record<string, unknown> | null {
  const s = reply.trim().replace(/^```(?:json)?|```$/g, "").trim();
  for (const x of [s, s.replace(/^\{\s*(?=\{)/, "")]) {
    try { const v = JSON.parse(x); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* try the next form */ }
  }
  return null;
}

const saidWords = (text: string, phrase: string) => ` ${words(text).map(normal).join(" ")} `.includes(` ${words(phrase).map(normal).join(" ")} `) && /[a-z]/i.test(phrase);

/** What the AI calls each field. */
const RAW: Record<Field, string> = { item: "item", quantity: "quantity", unit: "unit", unitPrice: "unit_price", deliverBy: "deliver_by" };

/** `price` is an amount that was said, but not clearly for one unit. */
export interface Checked { deal: Partial<Terms>; ask: Field[]; odd: number[]; price?: number }

/** Returns the accepted values, the fields to ask about, and numbers that fit nothing. */
export function accept(text: string, ai: Record<string, unknown> | null, today: string): Checked {
  const deal: Partial<Terms> = {}, ask = new Set<Field>();
  const said = roles(words(text), String(ai?.unit ?? ""), String(ai?.item ?? ""));
  const doubts: unknown[] = Array.isArray(ai?.ask) ? ai.ask : [];
  for (const f of FIELDS) {
    const v = doubts.includes(RAW[f]) ? null : ai?.[RAW[f]];
    if (f === "quantity" || f === "unitPrice") {
      let ok = typeof v === "number" && Number.isSafeInteger(v) && v > 0 && said[f] === v;
      if (f === "quantity") ok &&= said.counts.length === 1 && !said.dozens;
      else ok &&= (v as number) >= 1000 || said.naira === true; // "fifty each" could mean 50 or 50,000
      if (ok) deal[f] = v as number;
    } else if (f === "deliverBy") {
      const date = typeof v === "string" ? traceDate(text, v, today) : null;
      if (date) deal[f] = date;
    } else if (typeof v === "string" && saidWords(text, v)) deal[f] = v.trim().toLowerCase();
    if (deal[f] === undefined) ask.add(f);
  }
  if (deal.item && normal(deal.item) === normal(ai?.unit ?? "")) { delete deal.item; ask.add("item"); }
  // Every other number must fit the deal: the price, the quantity or the total
  // that code works out. If one does not, ask, because the price may be wrong.
  const { quantity, unitPrice } = deal;
  const fits = [quantity, unitPrice, (quantity ?? NaN) * (unitPrice ?? NaN)];
  const odd = [...new Set(said.loose)].filter((v) => !fits.includes(v));
  if (unitPrice && (odd.length > 0 || said.unread || (said.total && said.total !== fits[2]))) { delete deal.unitPrice; ask.add("unitPrice"); }
  const maybe = !said.unitPrice && !said.total && !said.unread && odd.length === 1 && odd[0]! >= 1000 ? { price: odd[0]! } : {};
  return { deal, ask: FIELDS.filter((f) => ask.has(f)), odd, ...maybe };
}

/** The one number in a short answer such as "fifty thousand naira", or null. */
export function oneNumber(text: string, field: "quantity" | "unitPrice"): number | null {
  const tokens = words(text), nums = scan(tokens);
  const unread = tokens.some((t, i) => CHANGES_PRICE.includes(t) || t.startsWith("dozen") || (SCALE.includes(t) && !nums.some((n) => i >= n.from && i <= n.to)));
  const [n, ...more] = nums.filter((x) => x.value !== 1 || nums.length === 1);
  if (!n || n.day || more.length > 0 || unread || !Number.isSafeInteger(n.value) || n.value <= 0) return null;
  const naira = tokens.some((t) => ["naira", "n", "ngn", "\u20a6"].includes(t));
  return field === "unitPrice" && n.value < 1000 && !naira ? null : n.value;
}

/** The one delivery day that a short answer can mean, or null. */
export function oneDate(text: string, today: string): string | null {
  const days = Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) + i * 864e5).toISOString().slice(0, 10));
  const fit = days.filter((d) => traceDate(text, d, today) === d);
  return fit.length === 1 ? fit[0]! : null;
}

const FILLER = new Set("a an the it is its na be of by in and i am we my for this that sir ma please abeg selling sell buying buy per each one".split(" "));

/** A short name such as "palm oil" or "bag", or null. */
export function shortName(text: string): string | null {
  const left = words(text).filter((t) => /^[a-z]+$/.test(t) && !FILLER.has(t));
  return left.length > 0 && left.length <= 3 ? left.join(" ") : null;
}

/** Spellings that speech engines give for the same sound. Every value is still read back to the caller. */
const SOUNDS: [RegExp, string][] = [
  [/\b(?:maze|mays|maiz|maise)\b/gi, "maize"],
  [/\b(?:nyra|nira|naera|nairah|nayra|neira)\b/gi, "naira"],
  [/\b(?:backs|begs|bugs)(?= of\b)/gi, "bags"],
  [/(?<=\bbags? of )(?:meals?|males?|mails?|mace|maids)\b/gi, "maize"],
  [/^(?:meals?|males?|mails?|mace|maids)(?=[.!]?$)/i, "maize"],
];
/** "Ten box of maize, 50,000 naira for one bag" is one unit, heard in two ways. */
const oneBag = (speech: string) => (/\b(?:one|a|per|each|every) bag\b/i.test(speech) ? speech.replace(/\b(?:box|boxes|books|back)(?= of\b)/gi, "bags") : speech);
export const tidy = (speech: string) => SOUNDS.reduce((s, [sound, word]) => s.replace(sound, word), oneBag(speech));

/** A deal filled in on a form, or null if any part of it is not usable. */
export function checkTerms(given: Record<string, unknown>, today: string): Terms | null {
  const item = shortName(String(given.item ?? "")), unit = shortName(String(given.unit ?? "")), { quantity, unitPrice, deliverBy } = given;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
  if (!item || !unit || !whole(quantity) || !whole(unitPrice) || !Number.isSafeInteger(quantity * unitPrice)) return null;
  if (typeof deliverBy !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(deliverBy)) return null;
  const days = Math.round((Date.parse(`${deliverBy}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 864e5);
  return days >= 0 && days <= MAX_DAYS_AHEAD ? { item, quantity, unit, unitPrice, deliverBy } : null;
}
