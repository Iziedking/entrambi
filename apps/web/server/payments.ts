// Payment requests for any sale. Two people share a link, and a business asks
// through the API. Both get the same answer, read from Stellar.
import { createHash } from "node:crypto";
import { Contract, Operation, StrKey, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";
import { amountOf, Desk, MARGIN_SECONDS, MAX_DAYS_AHEAD, NAIRA, paymentAnswer, SimulatedBank, STATE, Store, total, type DealRecord, type PaymentAnswer, type Terms } from "@entrambi/core";
import { approvalProblem, callFor, type Ask, type Step } from "@entrambi/core/approve";
import { NoAnswer, tagged, txLink, V } from "@entrambi/core/stellar";
import { classic, giveTestNaira } from "@entrambi/testnet";
import type { Ground } from "./ground.ts";
import { steal } from "./steal.ts";
import { Sorry } from "./visit.ts";

/** Limits for one visitor in an hour. */
export const HOURLY = { create: 30, wallet: 30, approve: 60, steal: 6 };
const MOST_PAYMENTS = 5000, MOST_NAIRA = 10_000_000, LONGEST = 80, MOST_STEALS = 2;
const HOUR = 3600_000, DAY = 86400_000, LAGOS = HOUR, FRESH_MS = 1500, WALLET_NAIRA = 1_000_000;
/** The practice account that every payment here goes to. The bank is simulated. */
const PRACTICE_ACCOUNT = "0000000101";

export interface Tx { what: string; result: "done" | "refused"; why?: string; link: string }
export interface PaymentView {
  id: string;
  for: string;
  amount: number;
  currency: "NGN";
  deliver_by: string;
  status: PaymentAnswer["status"];
  safe_to_send: boolean;
  safe_to_hand_over: boolean;
  message: string;
  /** From this moment the buyer can take back money that was not released. */
  refund_after: string;
  /** The wallet that locked the money, or that may lock it. */
  buyer: string | null;
  contract: string;
  deal: string;
  transactions: Tx[];
  /** Always true: test money, and a simulated bank. */
  test: true;
}

/** The address of a payment. It cannot be guessed, and it does not reveal the salt. */
const linkId = (deal: DealRecord) => createHash("sha256").update(`entrambi-link:${deal.salt}`).digest("base64url").slice(0, 16);
const lagosDay = (ms: number) => new Date(ms + LAGOS).toISOString().slice(0, 10);
const decode = <T>(read: () => T): T => {
  try { return read(); } catch { throw new Sorry("That request could not be read."); }
};

/** Checks what a stranger sent and turns it into deal terms. */
export function requestTerms(input: Record<string, unknown>, now = Date.now()): Terms {
  const amount = input.amount, by = input.deliver_by ?? lagosDay(now + 7 * DAY);
  const what = typeof input.for === "string" ? input.for.replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim() : "";
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 1 || amount > MOST_NAIRA) throw new Sorry(`"amount" must be a whole number of naira, from 1 to ${MOST_NAIRA.toLocaleString("en")}.`);
  if (!what || what.length > LONGEST) throw new Sorry(`"for" must say what is being sold, in ${LONGEST} characters or fewer.`);
  const date = typeof by === "string" && /^\d{4}-\d{2}-\d{2}$/.test(by) ? Date.parse(`${by}T00:00:00Z`) : NaN;
  if (Number.isNaN(date) || new Date(date).toISOString().slice(0, 10) !== by || by < lagosDay(now) || by > lagosDay(now + MAX_DAYS_AHEAD * DAY)) {
    throw new Sorry(`"deliver_by" must be a date like ${lagosDay(now + 7 * DAY)}, from today to ${MAX_DAYS_AHEAD} days ahead.`);
  }
  return { item: what, quantity: 1, unit: "order", unitPrice: amount, deliverBy: by };
}

export class Payments {
  readonly #ground: Ground;
  readonly #store: Store;
  readonly #desk: Desk;
  readonly #onError: (e: unknown) => void;
  readonly #byLink = new Map<string, DealRecord>();
  readonly #seen = new Map<string, { at: number; value: Promise<PaymentAnswer & { buyer: string | null }> }>();
  readonly #log = new Map<string, Tx[]>();
  readonly #steals = new Map<string, number>();
  readonly #stealing = new Set<string>();
  readonly #moving = new Set<string>();
  readonly #issued = new Map<string, { hash: string; at: number }>();
  readonly #used = new Map<string, number[]>();

  constructor(o: { ground: Ground; onError: (e: unknown) => void; path?: string }) {
    this.#ground = o.ground;
    this.#onError = o.onError;
    this.#store = new Store(o.path);
    this.#desk = new Desk({ chain: o.ground.chain, store: this.#store, bank: new SimulatedBank(this.#store.state.bank, this.#store.save) });
    for (const deal of this.#store.state.deals) this.#byLink.set(linkId(deal), deal);
  }

  /** Counts one use, and refuses when a visitor has had enough. */
  #count(what: keyof typeof HOURLY, visitor: string) {
    const now = Date.now(), key = `${what} ${visitor}`;
    for (const [k, times] of this.#used) if (now - times.at(-1)! > HOUR) this.#used.delete(k);
    const recent = (this.#used.get(key) ?? []).filter((t) => now - t < HOUR);
    if (recent.length >= HOURLY[what]) throw new Sorry("You have done this many times. Please wait an hour.");
    this.#used.set(key, [...recent, now]);
  }

  #find(id: string): DealRecord {
    const deal = this.#byLink.get(id);
    if (!deal) throw new Missing("There is no payment with that ID.");
    return deal;
  }

  #record(id: string, what: string, hash: string, why?: string) {
    this.#log.set(id, [...(this.#log.get(id) ?? []), { what, result: why === undefined ? "done" : "refused", ...(why === undefined ? {} : { why }), link: txLink(hash) }]);
  }

  /** Records a request on Stellar. No money moves. */
  async create(input: Record<string, unknown>, visitor: string): Promise<PaymentView> {
    const terms = requestTerms(input);
    if (this.#store.state.deals.length >= MOST_PAYMENTS) throw new Sorry("This test service is full. Please tell us on GitHub.");
    this.#count("create", visitor);
    const deal = await this.#desk.openDeal(terms, PRACTICE_ACCOUNT), id = linkId(deal);
    this.#byLink.set(id, deal);
    return this.view(id);
  }

  /** Read from Stellar. Visitors who ask at the same moment share one reading, and a finished payment never changes. */
  #answer(id: string, deal: DealRecord, fresh = false) {
    const last = this.#seen.get(id), now = Date.now();
    if (last && (last.at === Infinity || (!fresh && now - last.at < FRESH_MS))) return last.value;
    const value = this.#desk.read(deal, now / 1000).then((seen) => ({ ...paymentAnswer(seen?.onChain ?? null, seen?.now ?? NaN), buyer: seen?.onChain.buyer ?? null }));
    const seen = { at: now, value };
    this.#seen.set(id, seen);
    void value.then(({ status }) => { if (status === "paid" || status === "returned") seen.at = Infinity; }, () => {});
    return value;
  }

  async view(id: string, fresh = false): Promise<PaymentView> {
    const deal = this.#find(id), a = await this.#answer(id, deal, fresh);
    return {
      id, for: deal.terms.item, amount: total(deal.terms), currency: "NGN", deliver_by: deal.terms.deliverBy,
      status: a.status, safe_to_send: a.send, safe_to_hand_over: a.handOver, message: a.say,
      refund_after: new Date(deal.refundAfter * 1000).toISOString(), buyer: a.buyer,
      contract: this.#ground.chain.contractId, deal: deal.id, transactions: this.#log.get(id) ?? [], test: true,
    };
  }

  /** The deal, if Stellar says it is in this state now. */
  async #need(id: string, state: (typeof STATE)[number], sorry: string) {
    const deal = this.#find(id), seen = await this.#desk.read(deal, Date.now() / 1000);
    if (!seen) throw new Sorry("We cannot reach Stellar right now. Please try again.");
    if (STATE[seen.onChain.state] !== state) throw new Sorry(sorry);
    return { deal, onChain: seen.onChain, now: seen.now };
  }

  /** A lock this late would keep the buyer's money while the seller is told not to send. */
  async #waiting(id: string) {
    const found = await this.#need(id, "Open", "This payment is not waiting for money any more.");
    if (found.now >= found.deal.refundAfter - MARGIN_SECONDS) throw new Sorry("This request is too old. Ask the seller for a new link.");
    return found;
  }

  /**
   * Gets a buyer's practice wallet ready. The key is made on the buyer's device
   * and stays there, so a new wallet comes back as a transaction to sign.
   */
  async wallet(id: string, address: string, visitor: string): Promise<{ tx: string | null }> {
    if (!StrKey.isValidEd25519PublicKey(address)) throw new Sorry("That is not a Stellar address.");
    const { deal } = await this.#waiting(id);
    const { net, chain, issuer, asset, token } = this.#ground, amount = amountOf(deal.terms), payer = chain.payer();
    const has = await net.read(token, "balance", [V.addr(address)], payer.publicKey()).then(({ value }) => BigInt(value as bigint), () => null);
    this.#count("wallet", visitor);
    if (has !== null && has >= amount) { await this.#name(deal, address); return { tx: null }; }
    const start = amount > BigInt(WALLET_NAIRA) * NAIRA ? amount : BigInt(WALLET_NAIRA) * NAIRA;
    if (has !== null) {
      await Promise.all([giveTestNaira(net, { payer, issuer, token, to: address, amount: start }), this.#name(deal, address)]);
      return { tx: null };
    }
    const exists = await net.server.getAccount(address).then(() => true, () => false);
    if (!exists) {
      const made = await classic(net, payer, [Operation.createAccount({ destination: address, startingBalance: "2" })]);
      if (!made.ok) throw new Error("could not make a practice wallet");
    }
    const tx = (await net.builder(address, "100000"))
      .addOperation(Operation.changeTrust({ asset }))
      .addOperation(Operation.payment({ destination: address, asset, amount: String(start / NAIRA), source: issuer.publicKey() })).build();
    tx.sign(issuer);
    const now = Date.now();
    for (const [k, v] of this.#issued) if (now - v.at > HOUR) this.#issued.delete(k);
    this.#issued.set(address, { hash: Buffer.from(tx.hash()).toString("hex"), at: now });
    return { tx: tx.toXDR() };
  }

  /** Sends the wallet transaction that the buyer's device signed. Only the one we made is accepted. */
  async walletReady(id: string, address: string, signed: string): Promise<{ ok: true }> {
    const { deal } = await this.#waiting(id);
    const { net, chain } = this.#ground, tx = decode(() => TransactionBuilder.fromXDR(signed, chain.passphrase)) as Transaction;
    if (Buffer.from(tx.hash()).toString("hex") !== this.#issued.get(address)?.hash) throw new Sorry("That is not the wallet we prepared. Please start again.");
    this.#issued.delete(address);
    const [sent] = await Promise.all([net.submit(address, async () => tx), this.#name(deal, address)]);
    if (sent.done.status !== "SUCCESS") throw new Error("could not fill a practice wallet");
    return { ok: true };
  }

  /** Only the named wallet can lock. Anyone with the link may be the buyer, until someone locks. */
  async #name(deal: DealRecord, wallet: string) {
    const { ledger } = await this.#ground.chain.nameBuyer(deal.id, wallet);
    this.#store.update(deal, { lastLedger: ledger });
  }

  #ask(deal: DealRecord, step: Step, wallet: string): Ask {
    const { chain, token } = this.#ground;
    return { step, passphrase: chain.passphrase, contractId: chain.contractId, token, wallet, id: deal.id, payout: chain.payout, payoutId: deal.payoutId, refundAfter: deal.refundAfter, terms: deal.terms, salt: deal.salt };
  }

  #ready = (id: string, step: Step) => (step === "lock"
    ? this.#waiting(id)
    : this.#need(id, "Locked", "There is no locked money to release."));

  /** The approval that the buyer's device must check and sign. */
  async ask(id: string, step: Step, wallet: string, visitor: string) {
    if (!StrKey.isValidEd25519PublicKey(wallet)) throw new Sorry("That is not a Stellar address.");
    const { deal, onChain } = await this.#ready(id, step);
    if (step === "release" && onChain.buyer !== wallet) throw new Sorry("Only the buyer who locked this money can release it.");
    if (step === "lock" && onChain.buyer !== wallet) {
      this.#count("wallet", visitor);
      await this.#name(deal, wallet);
    }
    const { chain, net } = this.#ground, ask = this.#ask(deal, step, wallet), { contract, fn, args } = callFor(ask);
    const entries = await net.approvals(contract, fn, args, chain.payer().publicKey());
    if (entries.length !== 1 || approvalProblem(entries[0]!, ask)) throw new Error("Stellar asked for an unexpected approval");
    return { ask, entry: entries[0]!.toXdr("base64") };
  }

  /** Sends what the buyer's device signed, then believes only what Stellar shows. */
  async approve(id: string, step: Step, wallet: string, signed: string, visitor: string): Promise<PaymentView> {
    this.#count("approve", visitor);
    const { deal } = await this.#ready(id, step), ask = this.#ask(deal, step, wallet);
    const entry = decode(() => xdr.SorobanAuthorizationEntry.fromXdr(signed, "base64"));
    if (approvalProblem(entry, ask)) throw new Sorry("That approval is for something else.");
    const { chain, net } = this.#ground, { contract, fn, args } = callFor(ask), func = new Contract(contract).call(fn, ...args).body;
    if (func.type !== "invokeHostFunction") throw new Error("unexpected operation");
    const { hostFunction } = func.invokeHostFunctionOp;
    await this.#move(id, deal, step === "lock" ? "The buyer locks the money" : "The buyer releases the money to the seller", () => net.relay(hostFunction, [entry], chain.payer()));
    return this.view(id, true);
  }

  /** Once the deadline has passed, the money can only go back to the buyer. */
  async refund(id: string, visitor: string): Promise<PaymentView> {
    this.#count("approve", visitor);
    const { deal, now } = await this.#need(id, "Locked", "There is no locked money to return.");
    if (now < deal.refundAfter) throw new Sorry("The deadline has not passed yet.");
    const { chain, net } = this.#ground;
    await this.#move(id, deal, "The deadline passed, so the money goes back to the buyer", () => net.invoke(chain.contractId, "refund", [V.u64(deal.id)], chain.payer()));
    return this.view(id, true);
  }

  async #move(id: string, deal: DealRecord, what: string, send: () => Promise<{ hash: string; ledger: number }>) {
    if (this.#moving.has(id)) throw new Sorry("Please wait for the last step to finish.");
    this.#moving.add(id);
    try {
      const done = await send();
      this.#store.update(deal, { lastLedger: done.ledger });
      this.#record(id, what, done.hash);
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
      this.#onError(e);
      throw new Sorry("Stellar has not answered yet. This page keeps checking and will show the result.");
    } finally {
      this.#moving.delete(id);
    }
  }

  /** Our own server really tries to take the locked money. The results appear one by one in the view. */
  async steal(id: string, visitor: string): Promise<{ ok: true }> {
    const { deal } = await this.#need(id, "Locked", "There is no locked money to steal.");
    if (this.#stealing.has(id)) throw new Sorry("Our server is already trying.");
    const tries = this.#steals.get(id) ?? 0;
    if (tries >= MOST_STEALS) throw new Sorry("Our server has tried enough times. Stellar refused every one.");
    this.#count("steal", visitor);
    this.#steals.set(id, tries + 1);
    this.#stealing.add(id);
    const { payout } = this.#ground.chain, lock = (buyer: string, to: string) => callFor({ ...this.#ask(deal, "lock", buyer), payout: to }).args;
    void steal(this.#ground, {
      dealId: deal.id, buyer: "buyer", lock, release: [V.u64(deal.id), V.addr(tagged(payout, deal.payoutId))],
      record: (what, hash, why) => this.#record(id, what, hash, why),
    }).catch(this.#onError).finally(() => this.#stealing.delete(id));
    return { ok: true };
  }
}

/** No such payment. */
export class Missing extends Error {}
