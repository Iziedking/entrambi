// Payment requests for any sale. Two people share a link, and a business asks
// through the API. Both get the same answer, read from Stellar.
import { createHash } from "node:crypto";
import { Contract, Operation, StrKey, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";
import { amountOf, Desk, MARGIN_SECONDS, MAX_DAYS_AHEAD, NAIRA, paymentAnswer, SimulatedBank, STATE, Store, total, type DealRecord, type PaymentAnswer, type Terms } from "@entrambi/core";
import { approvalProblem, callFor, type Ask, type Step } from "@entrambi/core/approve";
import { CHAINS, isChain } from "@entrambi/core/cctp";
import { NoAnswer, payoutProblem, tagged, txLink, V } from "@entrambi/core/stellar";
import { classic, giveTestNaira } from "@entrambi/testnet";
import type { Ground, Money } from "./ground.ts";
import { steal } from "./steal.ts";
import { land, type Landed } from "./travel.ts";
import { Sorry } from "./visit.ts";

/** Limits for one visitor in an hour. */
export const HOURLY = { create: 30, wallet: 30, usdc: 20, abroad: 10, approve: 60, steal: 6 };
/** The most that one payment can ask for. We buy the test USDC that visitors use, so that limit is small. */
const MOST = { NGN: 10_000_000, USDC: 100 };
const MOST_PAYMENTS = 5000, LONGEST = 80, MOST_STEALS = 2;
const HOUR = 3600_000, DAY = 86400_000, LAGOS = HOUR, FRESH_MS = 1500, WALLET_NAIRA = 1_000_000;
/** The practice seller's bank account. The bank is simulated. */
const PRACTICE_ACCOUNT = "0000000101";

export interface Tx { what: string; result: "done" | "refused"; why?: string; link: string }
export interface PaymentView {
  id: string;
  for: string;
  amount: number;
  currency: "NGN" | "USDC";
  deliver_by: string;
  status: PaymentAnswer["status"];
  safe_to_send: boolean;
  safe_to_hand_over: boolean;
  message: string;
  /** From this moment the buyer can take back money that was not released. */
  refund_after: string;
  /** The wallet that locked the money, or that may lock it. */
  buyer: string | null;
  /** The Stellar account that a release pays. */
  pay_to: string;
  /** The seller's bank account, at our simulated bank. Null when the money goes to their own Stellar account. */
  bank: { name: string; ending: string } | null;
  contract: string;
  deal: string;
  transactions: Tx[];
  /** Always true: test money on the test network. */
  test: true;
}

const NO_USDC = "We could not get test USDC from the test exchange just now. Please try again in a minute.";

/** The address of a payment. It cannot be guessed, and it does not reveal the salt. */
const linkId = (deal: DealRecord) => createHash("sha256").update(`entrambi-link:${deal.salt}`).digest("base64url").slice(0, 16);
const lagosDay = (ms: number) => new Date(ms + LAGOS).toISOString().slice(0, 10);
const decode = <T>(read: () => T): T => {
  try { return read(); } catch { throw new Sorry("That request could not be read."); }
};

function currencyOf({ currency = "NGN" }: Record<string, unknown>): PaymentView["currency"] {
  if (currency === "NGN" || currency === "USDC") return currency;
  throw new Sorry('"currency" must be "NGN" or "USDC".');
}

/** Checks what a stranger sent and turns it into deal terms. */
export function requestTerms(input: Record<string, unknown>, now = Date.now()): Terms {
  const amount = input.amount, by = input.deliver_by ?? lagosDay(now + 7 * DAY);
  const what = typeof input.for === "string" ? input.for.replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim() : "";
  const currency = currencyOf(input), most = MOST[currency];
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 1 || amount > most) throw new Sorry(`"amount" must be a whole number of ${currency === "USDC" ? "USDC" : "naira"}, from 1 to ${most.toLocaleString("en")}.`);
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
  readonly #desks: Record<PaymentView["currency"], Desk>;
  readonly #money: Record<PaymentView["currency"], Money>;
  readonly #onError: (e: unknown) => void;
  readonly #byLink = new Map<string, DealRecord>();
  readonly #seen = new Map<string, { at: number; value: Promise<PaymentAnswer & { buyer: string | null }> }>();
  readonly #log = new Map<string, Tx[]>();
  readonly #steals = new Map<string, number>();
  readonly #stealing = new Set<string>();
  readonly #moving = new Set<string>();
  readonly #issued = new Map<string, { hash: string; at: number }>();
  readonly #used = new Map<string, number[]>();
  readonly #bank: SimulatedBank;
  readonly #landing = new Map<string, Promise<Landed | null>>();

  constructor(o: { ground: Ground; onError: (e: unknown) => void; path?: string }) {
    this.#ground = o.ground;
    this.#onError = o.onError;
    this.#store = new Store(o.path);
    const { chain, asset, token, issuer, usdc } = o.ground, bank = new SimulatedBank(this.#store.state.bank, this.#store.save);
    this.#bank = bank;
    this.#money = { NGN: { chain, asset, token, giver: issuer, gift: (destination, amount) => Operation.payment({ destination, asset, amount, source: issuer.publicKey() }) }, USDC: usdc };
    this.#desks = { NGN: new Desk({ chain, store: this.#store, bank }), USDC: new Desk({ chain: usdc.chain, store: this.#store, bank }) };
    for (const deal of this.#store.state.deals) this.#byLink.set(linkId(deal), deal);
  }

  /** Naira and USDC deals live in two contracts. */
  #of({ currency }: DealRecord) {
    const kind = currency ?? "NGN";
    return { desk: this.#desks[kind], money: this.#money[kind] };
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

  #record(id: string, what: string, hash: string, why?: string, link = txLink(hash)) {
    const log = this.#log.get(id) ?? [];
    if (log.some((t) => t.link === link && t.what === what)) return;
    this.#log.set(id, [...log, { what, result: why === undefined ? "done" : "refused", ...(why === undefined ? {} : { why }), link }]);
  }

  /** Records a request on Stellar. No money moves. */
  async create(input: Record<string, unknown>, visitor: string): Promise<PaymentView> {
    const terms = requestTerms(input), currency = currencyOf(input), payTo = input.pay_to, account = input.bank_account ?? PRACTICE_ACCOUNT;
    if (payTo !== undefined && (currency !== "USDC" || typeof payTo !== "string" || !StrKey.isValidEd25519PublicKey(payTo))) throw new Sorry('"pay_to" must be a Stellar account that starts with G, and "currency" must be "USDC".');
    if (typeof account !== "string" || !this.#bank.lookup(account)) throw new Sorry('"bank_account" must be a practice account: seven zeros and any three digits. Never send a real one.');
    if (payTo !== undefined && input.bank_account !== undefined) throw new Sorry('Send "bank_account" or "pay_to", not both.');
    if (this.#store.state.deals.length >= MOST_PAYMENTS) throw new Sorry("This test service is full. Please tell us on GitHub.");
    this.#count("create", visitor);
    if (payTo !== undefined) await this.#canReceive(payTo as string);
    const deal = await this.#desks[currency].openDeal(terms, account, undefined, currency === "USDC" ? { currency, ...(payTo === undefined ? {} : { payout: payTo as string }) } : {}), id = linkId(deal);
    this.#byLink.set(id, deal);
    return this.view(id);
  }

  /** Money released to an account that cannot hold USDC would be stuck until the deadline. */
  async #canReceive(payout: string) {
    const { token, asset, chain } = this.#money.USDC;
    const problem = await payoutProblem(this.#ground.net, { payout, token, issuer: asset.getIssuer()!, source: chain.payer().publicKey() });
    if (problem) throw new Sorry(`We cannot pay that Stellar account: ${problem}. Add test USDC to the wallet first, then try again.`);
  }

  /** Read from Stellar. Visitors who ask at the same moment share one reading, and a finished payment never changes. */
  #answer(id: string, deal: DealRecord, fresh = false) {
    const last = this.#seen.get(id), now = Date.now();
    if (last && (last.at === Infinity || (!fresh && now - last.at < FRESH_MS))) return last.value;
    const value = this.#of(deal).desk.read(deal, now / 1000).then((seen) => ({ ...paymentAnswer(seen?.onChain ?? null, seen?.now ?? NaN), buyer: seen?.onChain.buyer ?? null }));
    const seen = { at: now, value };
    this.#seen.set(id, seen);
    void value.then(({ status }) => { if (status === "paid" || status === "returned") seen.at = Infinity; }, () => {});
    return value;
  }

  async view(id: string, fresh = false): Promise<PaymentView> {
    const deal = this.#find(id), { chain } = this.#of(deal).money, a = await this.#answer(id, deal, fresh);
    return {
      id, for: deal.terms.item, amount: total(deal.terms), currency: deal.currency ?? "NGN", deliver_by: deal.terms.deliverBy,
      status: a.status, safe_to_send: a.send, safe_to_hand_over: a.handOver, message: a.say,
      refund_after: new Date(deal.refundAfter * 1000).toISOString(), buyer: a.buyer, pay_to: deal.payout ?? chain.payout, bank: deal.payout ? null : this.#payee(deal),
      contract: chain.contractId, deal: deal.id, transactions: this.#log.get(id) ?? [], test: true,
    };
  }

  #payee(deal: DealRecord) {
    const account = this.#store.state.bank.payouts[deal.payoutId]!;
    return { name: this.#bank.lookup(account)!.name, ending: account.slice(-3) };
  }

  /** The deal, if Stellar says it is in this state now. */
  async #need(id: string, state: (typeof STATE)[number], sorry: string) {
    const deal = this.#find(id), seen = await this.#of(deal).desk.read(deal, Date.now() / 1000);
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
   * Fills a buyer's wallet with the test money it needs. The key stays with the
   * buyer, so a wallet without that money comes back as a transaction to sign.
   * An `empty` wallet gets no money, because the buyer pays from another chain.
   */
  async wallet(id: string, address: string, visitor: string, empty = false): Promise<{ tx: string | null }> {
    if (!StrKey.isValidEd25519PublicKey(address)) throw new Sorry("That is not a Stellar address.");
    const { deal } = await this.#waiting(id);
    const { net } = this.#ground, { chain, asset, token, giver, gift } = this.#of(deal).money, amount = amountOf(deal.terms), payer = chain.payer(), usdc = deal.currency === "USDC";
    const has = await net.read(token, "balance", [V.addr(address)], payer.publicKey()).then(({ value }) => BigInt(value as bigint), () => null);
    this.#count("wallet", visitor);
    if (has !== null && (empty || has >= amount)) { await this.#name(deal, address); return { tx: null }; }
    if (usdc && !empty) {
      this.#count("usdc", visitor);
      await this.#ground.usdc.fill();
    }
    const start = usdc || amount > BigInt(WALLET_NAIRA) * NAIRA ? amount : BigInt(WALLET_NAIRA) * NAIRA;
    if (has !== null) {
      const filled = usdc
        ? classic(net, giver, [gift(address, String(start / NAIRA))]).then(({ ok }) => { if (!ok) throw new Sorry(NO_USDC); })
        : giveTestNaira(net, { payer, issuer: giver, token, to: address, amount: start });
      await Promise.all([filled, this.#name(deal, address)]);
      return { tx: null };
    }
    const exists = () => net.server.getAccount(address).then(() => true, () => false);
    if (!(await exists())) {
      const made = await classic(net, payer, [Operation.createAccount({ destination: address, startingBalance: "2" })]);
      // A page that was reloaded asks twice, and Stellar makes an account only once.
      if (!made.ok && !(await exists())) throw new Error("could not make a practice wallet");
    }
    const setup = (await net.builder(address, "100000")).addOperation(Operation.changeTrust({ asset }));
    const tx = (empty ? setup : setup.addOperation(gift(address, String(start / NAIRA)))).build();
    if (!empty) tx.sign(giver);
    const now = Date.now();
    for (const [k, v] of this.#issued) if (now - v.at > HOUR) this.#issued.delete(k);
    this.#issued.set(address, { hash: Buffer.from(tx.hash()).toString("hex"), at: now });
    return { tx: tx.toXDR() };
  }

  /** Sends the wallet transaction that the buyer's device signed. Only the one we made is accepted. */
  async walletReady(id: string, address: string, signed: string): Promise<{ ok: true }> {
    const { deal } = await this.#waiting(id);
    const { net } = this.#ground, tx = decode(() => TransactionBuilder.fromXDR(signed, net.passphrase)) as Transaction;
    if (Buffer.from(tx.hash()).toString("hex") !== this.#issued.get(address)?.hash) throw new Sorry("That is not the wallet we prepared. Please start again.");
    this.#issued.delete(address);
    const [sent] = await Promise.all([net.submit(address, async () => tx), this.#name(deal, address)]);
    if (sent.done.status !== "SUCCESS") throw deal.currency === "USDC" ? new Sorry(NO_USDC) : new Error("could not fill a practice wallet");
    return { ok: true };
  }

  #usdc(id: string): DealRecord {
    const deal = this.#find(id);
    if (deal.currency !== "USDC") throw new Sorry("Only a USDC payment can come from another chain.");
    return deal;
  }

  /** Our practice buyer pays from Arc, for visitors who have no wallet there. */
  async payAbroad(id: string, wallet: string, visitor: string): Promise<{ chain: string; hash: string }> {
    if (!StrKey.isValidEd25519PublicKey(wallet)) throw new Sorry("That is not a Stellar address.");
    this.#usdc(id);
    const { deal } = await this.#waiting(id);
    this.#count("abroad", visitor);
    return this.#ground.abroad.pay(total(deal.terms), wallet);
  }

  /** Brings a payment from another chain to the buyer's Stellar wallet. The page asks until it has arrived. */
  async arrive(id: string, wallet: string, chain: string, hash: string): Promise<{ arrived: boolean }> {
    const deal = this.#usdc(id);
    if (!StrKey.isValidEd25519PublicKey(wallet) || !isChain(chain) || !/^0x[0-9a-f]{64}$/i.test(hash)) throw new Sorry("That is not a payment we can follow.");
    const { net } = this.#ground, { token } = this.#money.USDC, { name, explorer } = CHAINS[chain], key = `${hash} ${wallet}`;
    const landing = this.#landing.get(key) ?? land({ net, payer: this.#money.USDC.chain.payer(), token, chain, hash, wallet, ...(this.#ground.signedBurn ? { signed: this.#ground.signedBurn } : {}) }).finally(() => this.#landing.delete(key));
    this.#landing.set(key, landing);
    const landed = await landing;
    if (!landed) return { arrived: false };
    this.#record(id, `The buyer pays on ${name}`, hash, undefined, `${explorer}/tx/${hash}`);
    if (landed.hash) this.#record(id, `The USDC arrives on Stellar from ${name}`, landed.hash);
    if (landed.units * 10n < amountOf(deal.terms)) throw new Sorry("Less than the price arrived. It is in your Stellar wallet, and nothing is locked.");
    return { arrived: true };
  }

  /** Only the named wallet can lock. Anyone with the link may be the buyer, until someone locks. */
  async #name(deal: DealRecord, wallet: string) {
    const { ledger } = await this.#of(deal).money.chain.nameBuyer(deal.id, wallet);
    this.#store.update(deal, { lastLedger: ledger });
  }

  #ask(deal: DealRecord, step: Step, wallet: string): Ask {
    const { chain, token } = this.#of(deal).money;
    return { step, passphrase: chain.passphrase, contractId: chain.contractId, token, wallet, id: deal.id, payout: deal.payout ?? chain.payout, payoutId: deal.payoutId, refundAfter: deal.refundAfter, terms: deal.terms, salt: deal.salt };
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
    const { net } = this.#ground, { chain } = this.#of(deal).money, ask = this.#ask(deal, step, wallet), { contract, fn, args } = callFor(ask);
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
    const { net } = this.#ground, { chain } = this.#of(deal).money, { contract, fn, args } = callFor(ask), func = new Contract(contract).call(fn, ...args).body;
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
    const { net } = this.#ground, { chain } = this.#of(deal).money;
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
    const { chain } = this.#of(deal).money, payout = deal.payout ?? chain.payout, lock = (buyer: string, to: string) => callFor({ ...this.#ask(deal, "lock", buyer), payout: to }).args;
    void steal({ ...this.#ground, chain }, {
      dealId: deal.id, buyer: "buyer", lock, release: [V.u64(deal.id), V.addr(tagged(payout, deal.payoutId))],
      record: (what, hash, why) => this.#record(id, what, hash, why),
    }).catch(this.#onError).finally(() => this.#stealing.delete(id));
    return { ok: true };
  }
}

/** No such payment. */
export class Missing extends Error {}
