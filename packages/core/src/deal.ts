// One deal, as one person said it.
import { Address, hash, nativeToScVal, scvSortedMap, xdr } from "@stellar/stellar-sdk";

export const FIELDS = ["item", "quantity", "unit", "unitPrice", "deliverBy"] as const;
export type Field = (typeof FIELDS)[number];

export interface Terms {
  item: string;
  quantity: number;
  unit: string;
  /** Whole naira for one unit. */
  unitPrice: number;
  /** YYYY-MM-DD, a day in Lagos. */
  deliverBy: string;
}

/** Test naira has seven decimals on Stellar. */
export const NAIRA = 10_000_000n;

/** "Tomatoes" and "tomato" are the same word on both sides. */
export const sameWord = (s: string) =>
  s.normalize("NFKC").toLowerCase().trim().split(/\s+/)
    .map((w) => w.replace(/ies$/, "y").replace(/(ch|sh|x|ss)es$/, "$1").replace(/oes$/, "o").replace(/([^s])s$/, "$1")).join(" ");

function whole(n: number, name: string) {
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a whole number above zero`);
  return n;
}

/** Worked out here, never taken from a caller or from the AI. */
export const total = (t: Terms) => whole(whole(t.quantity, "quantity") * whole(t.unitPrice, "unit price"), "total");
export const amountOf = (t: Terms) => BigInt(total(t)) * NAIRA;

const same: Record<Field, (a: Terms, b: Terms) => boolean> = {
  item: (a, b) => sameWord(a.item) === sameWord(b.item),
  quantity: (a, b) => a.quantity === b.quantity,
  unit: (a, b) => sameWord(a.unit) === sameWord(b.unit),
  unitPrice: (a, b) => a.unitPrice === b.unitPrice,
  deliverBy: (a, b) => a.deliverBy === b.deliverBy,
};
/** The fields on which two versions disagree. Empty means they match. */
export const differences = (a: Terms, b: Terms): Field[] => FIELDS.filter((f) => !same[f](a, b));

const text = (s: string) => nativeToScVal(s, { type: "string" });
const u64 = (n: number) => nativeToScVal(BigInt(n), { type: "u64" });

/**
 * The deal's fingerprint, stored on Stellar in place of the words. Each side
 * builds it from its own version. `salt` is 32 random bytes, so nobody can
 * find the deal by guessing.
 */
export function termsHash(o: { passphrase: string; contractId: string; terms: Terms; salt: Uint8Array }): Uint8Array {
  if (o.salt.length !== 32) throw new Error("salt must be 32 bytes");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.terms.deliverBy)) throw new Error("bad date");
  const fields: Record<string, xdr.ScVal> = {
    contract: Address.fromString(o.contractId).toScVal(),
    deliver_by: text(o.terms.deliverBy),
    item: text(sameWord(o.terms.item)),
    network: nativeToScVal(hash(o.passphrase)),
    quantity: u64(o.terms.quantity),
    salt: nativeToScVal(o.salt),
    total: u64(total(o.terms)),
    unit: text(sameWord(o.terms.unit)),
    unit_price: u64(o.terms.unitPrice),
    version: xdr.ScVal.scvSymbol("entrambi_terms_v1"),
  };
  const map = scvSortedMap(Object.entries(fields).map(([k, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val })));
  return hash(map.toXdr());
}
