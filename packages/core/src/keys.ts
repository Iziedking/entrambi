// A key press can be lost between phone networks, so every key can be said too.
// Fixed words only. No AI decides what the caller meant.
const tokens = (speech: string) => speech.toLowerCase().replace(/n[’']t\b/g, " not").match(/\d+|[a-z]+/g) ?? [];
const set = (words: string) => new Set(words.split(" "));

const YES = set("yes yeah yep yah ok okay sure one 1 right correct true"), NO = set("no nope nah not wrong incorrect change two 2");
const CHECK = set("check money one 1"), TRADER = set("trader buyer two 2"), AGAIN = set("again yes one 1");

function either(speech: string, one: Set<string>, two: Set<string>): "1" | "2" | undefined {
  const said = tokens(speech), first = said.some((w) => one.has(w)), second = said.some((w) => two.has(w));
  return first === second ? undefined : first ? "1" : "2"; // both, or neither, is not an answer
}
export const spokenYesNo = (speech: string) => either(speech, YES, NO);
export const spokenMenu = (speech: string) => either(speech, CHECK, TRADER);
export const spokenAgain = (speech: string) => either(speech, AGAIN, set("no not"));

const DIGIT: Record<string, string> = { zero: "0", oh: "0", o: "0", one: "1", two: "2", to: "2", too: "2", three: "3", four: "4", for: "4", five: "5", six: "6", seven: "7", eight: "8", ate: "8", nine: "9" };
const FILLER = set("the number is it its and my deal account please");

/** Exactly `count` digits and nothing else, such as "four one, double seven, zero two". */
export function spokenDigits(speech: string, count: number): string | undefined {
  let out = "", times = 1;
  for (const w of tokens(speech)) {
    if (w === "double" || w === "triple") { times = w === "double" ? 2 : 3; continue; }
    const d = /^\d+$/.test(w) ? w : DIGIT[w];
    if (d === undefined) { if (FILLER.has(w)) continue; return undefined; }
    out += d.repeat(times);
    times = 1;
  }
  return out.length === count ? out : undefined;
}
