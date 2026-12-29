import type { Compared, Input, Reply, Terms } from "@entrambi/core";
import type { PaymentView } from "../server/payments.ts";
import type { Act, Side, View } from "../server/visit.ts";
export type { Act, Compared, Reply, Side, Terms, View };
export type Payment = PaymentView & { pay_url: string };

/** Words from the server that can be shown as they are. */
export class Problem extends Error {
  readonly ended: boolean;
  constructor(message: string, ended = false) { super(message); this.ended = ended; }
}

async function send<T>(path: string, visit?: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      headers: { ...(visit ? { "x-visit": visit } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
  } catch {
    throw new Problem("No connection to our server. Check your internet and try again.");
  }
  const value = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Problem(value.error ?? "Something went wrong on our side. Please try again.", res.status === 404);
  return value;
}

export const start = () => send<{ visit: string; view: View }>("/api/visit", undefined, {});
export const look = (visit: string) => send<View>("/api/visit", visit);
export const act = (visit: string, what: Act, code?: string) => send<View>("/api/act", visit, { act: what, code });
export const fingerprint = <T>(visit: string, body: Record<string, unknown>) => send<T>("/api/fingerprint", visit, body);
export const step = (visit: string, side: Side, call: string, n: number, input: Input) =>
  send<{ reply: Reply; view: View }>("/api/call/step", visit, { side, call, step: n, ...input });
export const dial = (visit: string, session: string, n: number, keys: string) => send<{ reply: Reply; view: View }>("/api/dial/step", visit, { session, step: n, keys });
export const find = (visit: string, number: string) => send<{ number: string }>("/api/trader", visit, { do: "find", number });
export const say = (visit: string, number: string, deal: Terms) => send<{ found: Compared; view: View }>("/api/trader", visit, { do: "say", number, deal });
export const bank = (visit: string, account: string, link: boolean) => send<{ name: string; view: View }>("/api/bank", visit, { account, link });

/** The public API, used here exactly as any other website would use it. */
export const createPayment = (request: { amount: number; for: string; deliver_by?: string; currency?: Payment["currency"]; pay_to?: string; bank_account?: string }) => send<Payment>("/v1/payments", undefined, request);
export const checkPayment = (id: string) => send<Payment>(`/v1/payments/${id}`);
/** The buyer's own steps. */
export const payStep = <T>(id: string, body: Record<string, unknown>) => send<T>(`/api/pay/${id}`, undefined, body);
