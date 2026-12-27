// Fixed ways to say things aloud.
import { total, type Field, type Terms } from "./deal.ts";

export const money = (n: number) => `${n.toLocaleString("en")} naira`;
export const many = (n: number, unit: string) => (n === 1 ? unit : /(ch|sh|x|ss)$/.test(unit) ? `${unit}es` : unit.endsWith("s") ? unit : `${unit}s`);
export const sayDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${iso}T12:00:00Z`)).replace(",", "");
/** "482107" as "4 8 2 1 0 7", so a phone voice reads each digit. */
export const digits = (s: string) => s.split("").join(" ");

export const readBack = (t: Terms) =>
  `${t.quantity.toLocaleString("en")} ${many(t.quantity, t.unit)} of ${t.item}, ${money(t.unitPrice)} for one ${t.unit}. ` +
  `Total ${money(total(t))}. Deliver by ${sayDate(t.deliverBy)}.`;

export function sayField(f: Field, t: Terms): string {
  switch (f) {
    case "item": return t.item;
    case "quantity": return `${t.quantity.toLocaleString("en")} ${many(t.quantity, t.unit)}`;
    case "unit": return `by the ${t.unit}`;
    case "unitPrice": return `${money(t.unitPrice)} for one ${t.unit}`;
    case "deliverBy": return sayDate(t.deliverBy);
  }
}
