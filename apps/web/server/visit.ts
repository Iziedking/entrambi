// One visitor's private demo: two phones, a trader's wallet and what happened
// on Stellar. Nothing is shared with other visitors except the contract.
import { randomBytes } from "node:crypto";
import { Contract, type Keypair, xdr } from "@stellar/stellar-sdk";
import { approvalProblem, callFor, type Ask, type Step } from "@entrambi/core/approve";
import {
  amountOf, CallLine, checkTerms, Desk, DialLine, digits, FIELDS, many, money, NAIRA, Ringer, sayDate, SimulatedBank, STATE, Store, termsHash, total,
  type Chain, type Compared, type DealRecord, type Field, type Input, type ReleaseEvent, type Reply, type Terms,
} from "@entrambi/core";
import { lockArgs, NoAnswer, tagged, txLink, V, type Done, type Payment } from "@entrambi/core/stellar";
import { attack, giveTestNaira, sample, traderWallet } from "@entrambi/testnet";
import type { Answers, Source } from "./ai.ts";
import type { Feed } from "./feed.ts";
import type { Ground } from "./ground.ts";
import { PHONE_STEPS } from "./twilio.ts";

export type Side = "farmer" | "trader";
export type Act = "lock" | "release" | "steal" | "late" | "fund";
type Phase = (typeof STATE)[number];

/** One line in "What Stellar recorded". */
export interface Entry { id: number; what: string; result: "done" | "refused"; why?: string; link: string }

const LATE_SECONDS = 60;
/** Limits for one visitor. Deals are recorded one at a time for everyone. */
export const MOST = { deals: 6, calls: 60, steals: 3, late: 2, ai: 40, wallets: 2, approvals: 30, funds: 3 };
const UNUSED = 10 * 60_000, FORGET = 60 * 60_000, LOOKING = 60_000, ON_THE_LINE = 60_000;
/** Longer than any transaction of ours stays valid (two minutes). After this, one that has not landed never will. */
const GIVE_UP = 3 * 60_000;
const WAIT = "Stellar has not answered the last step yet. Please wait a moment.";
const START_NAIRA = 1_000_000, FUND_NAIRA = 500_000;
/** The one wallet build that we pay to create, from stellar/smart-account-kit 0.11.1. */
export const WALLET_CODE = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
/** One step of a real call. Words are shown to this visit alone and kept only in memory. Typed numbers are only counted. */
const stepWords = ({ speech, keys }: Input, step: number, { expect, keys: count }: Reply) => {
  const got = step === 0 ? "Answered" : keys ? `Heard ${keys.length} ${keys.length === 1 ? "key" : "keys"}` : speech ? `Heard "${speech.slice(0, 160)}"` : "Heard nothing";
  const next = { speech: "asked for words", keys: `asked for ${count} ${count === 1 ? "key" : "keys"}`, either: "asked for words or keys", wait: "asked to wait", end: "ended the call" }[expect];
  return `${got}, ${next}`;
};
/** An error whose words are safe to show to the visitor. */
export class Sorry extends Error {}

const decode = <T>(read: () => T): T => {
  try { return read(); } catch { throw new Sorry("That request could not be read."); }
};
const label: Record<Field, string> = { item: "Produce", quantity: "How many", unit: "Sold by the", unitPrice: "Price for one", deliverBy: "Deliver by" };
const show = (f: Field, t: Terms) => {
  switch (f) {
    case "item": return t.item;
    case "quantity": return `${t.quantity.toLocaleString("en")} ${many(t.quantity, t.unit)}`;
    case "unit": return t.unit;
    case "unitPrice": return money(t.unitPrice);
    case "deliverBy": return sayDate(t.deliverBy);
  }
};

export class Visit {
  readonly id = randomBytes(18).toString("base64url");
  readonly sample = sample();
  readonly #began = Date.now();
  #touched = Date.now();
  readonly #used = { deals: 0, calls: 0, steals: 0, late: 0, ai: 0, wallets: 0, approvals: 0, funds: 0 };
  #recording = false;
  readonly #answers: Answers;
  readonly #onError: (e: unknown) => void;
  readonly #ground: Ground;
  readonly #store = new Store();
  readonly #bank = new SimulatedBank(this.#store.state.bank);
  readonly #desk: Desk;
  readonly #phone: CallLine;
  /** The farmer's menus, for a phone with no internet. */
  readonly #dial: DialLine;
  /** A real phone, with its own limits and its own live AI. Off unless our server has a Twilio account. */
  readonly #real: { line: CallLine; address: string } | undefined;
  readonly phoneKey = randomBytes(18).toString("base64url");
  #lastHeard = 0;
  #steps: string[] = [];
  readonly #ringer: Ringer;
  readonly #payments: (cursor: string | undefined) => Promise<{ events: Payment[]; cursor: string }>;
  #paid: string | undefined;
  #trader: Keypair | undefined;
  /** A wallet that only the trader's own device can use. Our server never has its key. */
  #passkey: { wallet: string; namedFor?: string; asked?: Ask } | undefined;
  /** Who holds the approval for the locked deal. */
  #lockedBy: "test key" | "fingerprint" | undefined;
  /** A step that was sent and not yet seen on Stellar. Nothing else may start until we know. */
  #unsure: { deal: DealRecord; want: "Locked" | "Released"; what: string; hash: string; until: number } | undefined;
  #log: Entry[] = [];
  #deal: DealRecord | undefined;
  #said: { terms: Terms; wrong: Field[] } | undefined;
  #phase: Phase = "Open";
  /** Where each earlier deal of this visit ended up. */
  readonly #before = new Map<string, Phase>();
  /** The trader's own practice account, for adding test money. */
  #linked: string | undefined;
  /** Test naira in the trader's wallet, as Stellar last showed it. */
  #balance: { wallet: string; naira: bigint } | undefined;
  #count = true;
  #late: { deal: DealRecord; deadline: number; phase: Phase } | undefined;
  #ring: { number: string; say: string } | undefined;
  #busy: string | undefined = "Making a test wallet for the trader";
  #problem: string | undefined;
  #source: Source | undefined;

  constructor(o: { ground: Ground; answers: Answers; releases: Feed<ReleaseEvent>; payments: Feed<Payment>; onError: (e: unknown) => void; phone?: { answers: Answers; origin: string } }) {
    this.#ground = o.ground;
    this.#answers = o.answers;
    this.#onError = o.onError;
    const { chain } = o.ground;
    const watched: Chain = {
      passphrase: chain.passphrase, contractId: chain.contractId,
      open: async (d) => {
        if (this.#recording || this.#used.deals >= MOST.deals) throw new Error("over this visitor's limit of deals");
        this.#recording = true;
        try {
          const done = await chain.open(d);
          this.#used.deals += 1;
          this.#record("The deal is recorded. No money moves", done.hash);
          return done;
        } finally { this.#recording = false; }
      },
      nameBuyer: async (id, wallet) => {
        const done = await chain.nameBuyer(id, wallet);
        this.#record("The trader's wallet is named", done.hash);
        return done;
      },
      readDeal: (id, minLedger) => chain.readDeal(id, minLedger),
    };
    this.#desk = new Desk({ chain: watched, store: this.#store, bank: this.#bank });
    const line = (answers: Answers, maxSteps: number) => new CallLine({
      desk: this.#desk, onError: o.onError, maxSteps,
      understand: (speech, today) => {
        const live = this.#used.ai < MOST.ai;
        if (live && answers.live) this.#used.ai += 1;
        return answers.understand(speech, today, this.sample, (s) => { this.#source = s; }, live);
      },
      onDeal: (deal) => this.#start(deal),
      onCompare: (deal, terms, wrong) => this.#compared(deal, terms, wrong),
    });
    this.#phone = line(o.answers, 45);
    this.#dial = new DialLine({ desk: this.#desk, onError: o.onError, onDeal: (deal) => this.#start(deal) });
    this.#real = o.phone && { line: line(o.phone.answers, PHONE_STEPS), address: `${o.phone.origin}/api/phone/${this.phoneKey}/0` };
    this.#ringer = new Ringer(this.#desk, o.releases.reader(), (deal, say) => {
      this.#ring = { number: deal.number, say };
      if (deal === this.#deal) this.#phase = "Released"; // the ringer has just read this from Stellar
    });
    this.#payments = o.payments.reader();
    void this.#work(this.#busy!, async () => {
      this.#trader = await traderWallet(o.ground.net, { payer: chain.payer(), issuer: o.ground.issuer, asset: o.ground.asset, amount: String(START_NAIRA) });
    });
  }

  call(side: Side, call: string, step: number, input: Input): Promise<Reply> {
    this.#begin(side, step);
    return this.#phone.handle(`${side}:${call}`, step, input, side);
  }

  /** One screen of the farmer's dial code. */
  dial(session: string, step: number, keys: string): Promise<Reply> {
    this.#begin("farmer", step);
    return this.#dial.handle(session, step, { keys }, "farmer");
  }

  #begin(side: Side, step: number) {
    this.#touched = Date.now();
    if (step === 0) {
      if (side === "farmer" && (this.#recording || this.#used.deals >= MOST.deals)) {
        throw new Sorry(this.#recording ? "A deal is still being recorded. Please wait a moment." : "This demo has reached its limit of deals. Please start a new one.");
      }
      if (this.#used.calls >= MOST.calls) throw new Sorry("This demo has reached its limit of calls. Please start a new one.");
      this.#used.calls += 1;
    }
  }

  /** The app looks up the number that the farmer gave. It says nothing about the deal itself. */
  find(number: string) {
    this.#touched = Date.now();
    const now = Date.now(), { limits, store } = this.#desk;
    if (limits.blocked(this.id, now)) throw new Sorry("Too many tries. Please wait an hour, or start again.");
    if (!store.byNumber(number)) {
      limits.fail(this.id, now);
      throw new Sorry("We do not know that number. Ask the farmer to read it again.");
    }
    return { number };
  }

  /** The trader's own version, from the app. It goes through the same rule as a call. */
  async say(number: string, given: Record<string, unknown>): Promise<Compared> {
    this.find(number);
    const terms = checkTerms(given, new Date(Date.now() + 3600_000).toISOString().slice(0, 10)); // a day in Lagos
    if (!terms) throw new Sorry("Please fill in every part of the deal. Delivery must be within 27 days.");
    const deal = this.#store.byNumber(number)!;
    return this.#desk.compare(deal, terms, this.id, Date.now(), (wrong) => this.#compared(deal, terms, wrong));
  }

  /** Shows who owns a practice account, and links it if the trader says so. */
  bank(account: string, link: boolean) {
    this.#touched = Date.now();
    const found = this.#bank.lookup(account);
    if (!found) throw new Sorry("That is not a practice account. Use seven zeros and any three numbers.");
    if (link) this.#linked = account;
    return found;
  }

  /** Once the versions have matched, a later wrong one does not replace them. */
  #compared(deal: DealRecord, terms: Terms, wrong: Field[]) {
    if (deal === this.#deal && (!deal.traderTerms || wrong.length === 0)) this.#said = { terms, wrong };
  }

  /** One step of a call from a real phone. It uses the same deals as the phones on the page. */
  async realCall(call: string, step: number, input: Input, caller: string, resume = false): Promise<Reply> {
    if (!this.#real) throw new Error("the real phone is off");
    this.#touched = Date.now();
    if (step === 0) {
      if (this.#used.calls >= MOST.calls) throw new Sorry("This demo has reached its limit of calls. Please start a new one.");
      this.#used.calls += 1;
    }
    const reply = await this.#real.line.handle(`real:${call}`, step, input, caller, resume);
    if (step === 0) this.#steps = [];
    this.#steps[step] ??= stepWords(input, step, reply);
    this.#lastHeard = reply.expect === "end" ? 0 : Date.now();
    return reply;
  }

  #start(deal: DealRecord) {
    if (deal === this.#deal) return; // a call that dropped and the one that carried on can both report it
    if (this.#deal) this.#before.set(this.#deal.id, this.#phase);
    this.#deal = deal;
    this.#said = undefined;
    this.#phase = "Open";
    this.#lockedBy = undefined;
    this.#ring = undefined;
  }

  /** Starts one piece of work. The page sees the result in `view`. */
  act(act: Act, code: string) {
    this.#touched = Date.now();
    if (this.#busy) throw new Sorry("Please wait for the last step to finish.");
    if (this.#unsure) throw new Sorry(WAIT);
    if (!this.#trader) throw new Sorry("The test wallet is not ready. Start a new demo.");
    if (act === "late") {
      if (this.#late || this.#used.late >= MOST.late) throw new Sorry("This demo has already shown a missed deadline.");
      if (this.#recording || this.#used.deals >= MOST.deals) throw new Sorry("This demo cannot record another deal now.");
      this.#used.late += 1;
    }
    if (act === "fund") {
      if (!this.#linked) throw new Sorry("Link a bank account first.");
      if (this.#used.funds >= MOST.funds) throw new Sorry("This demo has added test money enough times.");
      this.#used.funds += 1;
    }
    if (act === "steal" && ++this.#used.steals > MOST.steals) throw new Sorry("Our server has tried enough times. Stellar refused every one.");
    const work: Record<Act, [string, () => Promise<void>]> = {
      lock: ["Locking the money on Stellar", () => this.#lock(code)],
      release: ["Releasing the money", () => this.#release()],
      steal: ["Our server is trying to take the money", () => this.#steal()],
      late: ["Setting up a deal with a one-minute deadline", () => this.#missDeadline()],
      fund: ["Moving test money from your practice bank", () => this.#fund()],
    };
    void this.#work(work[act][0], work[act][1]);
  }

  /** Pays for a new fingerprint wallet, and nothing else, then puts test naira in it. */
  makeWallet(func: string, auth: string[]) {
    return this.#answer("Making a wallet for your fingerprint", async () => {
      if (this.#lockedBy === "test key" && this.#phase === "Locked") throw new Sorry("Finish the locked deal first. It was locked with the test key.");
      if (this.#passkey) throw new Sorry("This demo already has a fingerprint wallet.");
      if (++this.#used.wallets > MOST.wallets) throw new Sorry("This demo has reached its limit of wallets. Please start a new one.");
      const host = decode(() => xdr.HostFunction.fromXdr(func, "base64")), entries = auth.map((a) => decode(() => xdr.SorobanAuthorizationEntry.fromXdr(a, "base64")));
      if (host.type !== "hostFunctionTypeCreateContractV2" || host.createContractV2.executable.type !== "contractExecutableWasm"
        || Buffer.from(host.createContractV2.executable.wasmHash.toBytes()).toString("hex") !== WALLET_CODE) throw new Sorry("That is not a wallet we know.");
      const { net, chain, issuer, token } = this.#ground, made = await net.relay(host, entries, chain.payer());
      const wallet = String(made.value);
      this.#record("A wallet for the trader's fingerprint", made.hash);
      await giveTestNaira(net, { payer: chain.payer(), issuer, token, to: wallet, amount: BigInt(START_NAIRA) * NAIRA });
      this.#passkey = { wallet };
      return { wallet, hash: made.hash, ledger: made.ledger };
    });
  }

  /** The approval that the page must check and sign. For a lock, the page code names the wallet first. */
  ask(step: Step, code: string) {
    return this.#answer("Preparing your approval", async () => {
      const deal = this.#need(step === "lock" ? "Open" : "Locked", `There is nothing to ${step} now.`), mine = this.#passkey;
      if (!deal.traderTerms) throw new Sorry("The two versions do not match yet.");
      if (!mine || (step === "release" && this.#lockedBy !== "fingerprint")) throw new Sorry("This needs a fingerprint wallet.");
      this.#countApproval();
      if (step === "lock" && mine.namedFor !== deal.id) {
        await this.#name(deal, code, mine.wallet);
        mine.namedFor = deal.id;
      }
      const { chain, net, token } = this.#ground;
      const ask: Ask = {
        step, passphrase: chain.passphrase, contractId: chain.contractId, token, wallet: mine.wallet, id: deal.id,
        payout: chain.payout, payoutId: deal.payoutId, refundAfter: deal.refundAfter, terms: deal.traderTerms, salt: deal.salt,
      };
      const { contract, fn, args } = callFor(ask), entries = await net.approvals(contract, fn, args, chain.payer().publicKey());
      if (entries.length !== 1 || approvalProblem(entries[0]!, ask)) throw new Error("Stellar asked for an unexpected approval");
      mine.asked = ask;
      return { ask, entry: entries[0]!.toXdr("base64") };
    });
  }

  /** Sends the approval that the trader's device signed. Only the step we asked for is accepted. */
  approve(step: Step, signed: string) {
    return this.#answer(step === "lock" ? "Locking the money on Stellar" : "Releasing the money", async () => {
      const deal = this.#need(step === "lock" ? "Open" : "Locked", `There is nothing to ${step} now.`), ask = this.#passkey?.asked;
      if (!ask || ask.step !== step || ask.id !== deal.id) throw new Sorry("Please start this step again.");
      this.#countApproval();
      const entry = decode(() => xdr.SorobanAuthorizationEntry.fromXdr(signed, "base64"));
      if (approvalProblem(entry, ask)) throw new Sorry("That approval is for something else.");
      const { chain, net } = this.#ground, { contract, fn, args } = callFor(ask);
      const func = new Contract(contract).call(fn, ...args).body;
      if (func.type !== "invokeHostFunction") throw new Error("unexpected operation");
      const { hostFunction } = func.invokeHostFunctionOp, send = () => net.relay(hostFunction, [entry], chain.payer());
      if (step === "lock") await this.#move(deal, "Locked", `The trader's fingerprint locks ${money(total(ask.terms))}`, send);
      else await this.#move(deal, "Released", "The trader's fingerprint releases the money to the farmer's bank number", send);
      return {};
    });
  }

  #countApproval() {
    if (++this.#used.approvals > MOST.approvals) throw new Sorry("This demo has reached its limit of approvals. Please start a new one.");
  }

  /** Work whose result goes straight back to the page. */
  async #answer<T>(busy: string, work: () => Promise<T>): Promise<T> {
    this.#touched = Date.now();
    if (this.#busy) throw new Sorry("Please wait for the last step to finish.");
    if (this.#unsure) throw new Sorry(WAIT);
    this.#busy = busy;
    this.#problem = undefined;
    try {
      return await work();
    } catch (e) {
      if (e instanceof Sorry) throw e;
      this.#onError(e);
      throw new Sorry("Stellar did not finish that step. Nothing is shown as done unless Stellar recorded it. Please try again.");
    } finally {
      this.#busy = undefined;
    }
  }

  /** The wallet that the app shows: the fingerprint one, once there is one. */
  #wallet = () => this.#passkey?.wallet ?? this.#trader?.publicKey();

  async #fund() {
    const { net, chain, issuer, token } = this.#ground;
    const done = await giveTestNaira(net, { payer: chain.payer(), issuer, token, to: this.#wallet()!, amount: BigInt(FUND_NAIRA) * NAIRA });
    this.#record(`${money(FUND_NAIRA)} of test money added to the trader's wallet`, done.hash);
  }

  /** Counts the trader's test money again after anything has changed on Stellar. */
  async #countMoney() {
    const wallet = this.#wallet();
    if (!wallet || (!this.#count && this.#balance?.wallet === wallet)) return;
    this.#count = false;
    try {
      const { net, chain, token } = this.#ground, { value } = await net.read(token, "balance", [V.addr(wallet)], chain.payer().publicKey());
      this.#balance = { wallet, naira: BigInt(value as bigint) / NAIRA };
    } catch (e) {
      this.#count = true; // try again at the next look
      throw e;
    }
  }

  async #name(deal: DealRecord, code: string, wallet: string) {
    await this.#desk.nameTrader(deal, { code, wallet, caller: this.id })
      .catch((e: unknown) => { throw e instanceof Error && /code|tries/.test(e.message) ? new Sorry("That code is wrong, used or too old. Compare the deal again for a new one.") : e; });
  }

  async #work(busy: string, work: () => Promise<void>) {
    this.#busy = busy;
    this.#problem = undefined;
    try {
      await work();
    } catch (e) {
      this.#problem = e instanceof Sorry ? e.message : "Stellar did not finish that step. Nothing is shown as done unless Stellar recorded it. Please try again.";
      if (!(e instanceof Sorry)) this.#onError(e);
    } finally {
      this.#busy = undefined;
    }
  }

  #record(what: string, hash: string, why?: string) {
    this.#count = true;
    this.#log.push({ id: this.#log.length + 1, what, result: why === undefined ? "done" : "refused", ...(why === undefined ? {} : { why }), link: txLink(hash) });
  }

  #need(phase: Phase, sorry: string): DealRecord {
    if (!this.#deal || this.#phase !== phase) throw new Sorry(sorry);
    return this.#deal;
  }

  /**
   * Sends one step, then believes only what Stellar shows. The money may move
   * even when the answer is lost, so `poll` keeps looking until we know.
   */
  async #move(deal: DealRecord, want: "Locked" | "Released", what: string, send: () => Promise<Done>) {
    let hash: string;
    try {
      const done = await send();
      this.#store.update(deal, { lastLedger: done.ledger });
      hash = done.hash;
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
      this.#onError(e);
      hash = e.hash;
    }
    this.#unsure = { deal, want, what, hash, until: Date.now() + GIVE_UP };
    await this.#settle();
    if (this.#unsure) throw new Sorry("Stellar has not answered yet. We keep asking, and this page will show the result.");
  }

  async #settle() {
    const step = this.#unsure;
    if (!step) return;
    const seen = await this.#desk.look(step.deal);
    if (!seen || this.#unsure !== step) return;
    const happened = seen.state === step.want || (step.want === "Locked" && seen.state !== "Open");
    if (!happened && Date.now() < step.until) return;
    this.#unsure = undefined;
    if (happened) this.#record(step.what, step.hash);
    this.#problem = happened ? undefined : "Stellar did not record that step. Please try again.";
    if (step.deal !== this.#deal) return;
    this.#phase = seen.state;
    if (seen.state !== "Open") this.#lockedBy = seen.buyer === this.#passkey?.wallet ? "fingerprint" : "test key";
  }

  /** Always read from Stellar, never assumed from what we just sent. */
  async #reread(deal: DealRecord): Promise<Phase> {
    const phase = await this.#desk.state(deal);
    if (!phase) throw new Error("could not read the deal back");
    return phase;
  }

  #lockArgs(deal: DealRecord, buyer: string, payout = this.#ground.chain.payout) {
    const { passphrase, contractId } = this.#ground.chain, terms = deal.traderTerms!;
    return lockArgs({
      id: deal.id, buyer, payout, payoutId: deal.payoutId, amount: amountOf(terms), refundAfter: deal.refundAfter,
      termsHash: termsHash({ passphrase, contractId, terms, salt: Buffer.from(deal.salt, "hex") }),
    });
  }

  async #lock(code: string) {
    const deal = this.#need("Open", "There is no open deal to lock.");
    if (!deal.traderTerms) throw new Sorry("The two versions do not match yet.");
    const { chain, net } = this.#ground, trader = this.#trader!;
    await this.#name(deal, code, trader.publicKey());
    await this.#move(deal, "Locked", `The trader locks ${money(total(deal.traderTerms))}`,
      () => net.invoke(chain.contractId, "lock", this.#lockArgs(deal, trader.publicKey()), chain.payer(), [trader]));
  }

  async #release() {
    const deal = this.#need("Locked", "There is no locked money to release.");
    if (this.#lockedBy === "fingerprint") throw new Sorry("Only the trader's fingerprint can release this. Our server does not have that key.");
    const { chain, net } = this.#ground;
    await this.#move(deal, "Released", "The trader releases the money to the farmer's bank number",
      () => net.invoke(chain.contractId, "release", this.#releaseArgs(deal), chain.payer(), [this.#trader!]));
  }

  #releaseArgs = (deal: DealRecord) => [V.u64(deal.id), V.addr(tagged(this.#ground.chain.payout, deal.payoutId))];

  /** Real attempts with our own server's key. Each one is sent and must fail. */
  async #steal() {
    const deal = this.#need("Locked", "There is no locked money to steal.");
    const { chain, net, line, wasmHash } = this.#ground, us = line.publicKey();
    const tries: [string, string, Parameters<typeof attack>[1]["args"]][] = [
      ["Our server tries to release the money itself", "release", this.#releaseArgs(deal)],
      ["Our server tries to refund before the deadline", "refund", [V.u64(deal.id)]],
      ["Our server tries to name another trader", "name_buyer", [V.u64(deal.id), V.addr(us)]],
      ["Our server tries to swap in its own payout account", "lock", this.#lockArgs(deal, us, us)],
    ];
    for (const [what, fn, args] of tries) {
      const r = await attack(net, { contractId: chain.contractId, wasmHash, dealId: deal.id, fn, args, attacker: line });
      if (!r.failed) throw new Error(`an attack was not refused: ${fn}`);
      this.#record(what, r.hash, REASON[r.why] ?? r.why);
    }
    this.#phase = await this.#reread(deal);
  }

  /** A second, smaller deal whose deadline is really one minute away. */
  async #missDeadline() {
    const { chain, net } = this.#ground, trader = this.#trader!;
    const terms: Terms = { item: "maize", quantity: 2, unit: "bag", unitPrice: 50_000, deliverBy: this.sample.deliverBy };
    const now = async () => Number((await net.server.getLatestLedger()).closeTime);
    const deadline = (await now()) + LATE_SECONDS;
    const deal = await this.#desk.openDeal(terms, "0000000102", deadline);
    this.#store.update(deal, { traderTerms: terms });
    await this.#desk.nameTrader(deal, { code: this.#desk.issuePageCode(deal), wallet: trader.publicKey(), caller: this.id });
    const locked = await net.invoke(chain.contractId, "lock", this.#lockArgs(deal, trader.publicKey()), chain.payer(), [trader]);
    this.#record(`Second deal: the trader locks ${money(total(terms))}`, locked.hash);
    this.#store.update(deal, { lastLedger: locked.ledger });
    this.#late = { deal, deadline, phase: await this.#reread(deal) };
    this.#busy = "Waiting for the real deadline to pass";
    while ((await now()) < deadline) await new Promise((r) => setTimeout(r, 2000));
    const back = await net.invoke(chain.contractId, "refund", [V.u64(deal.id)], chain.payer());
    this.#record("Second deal: the deadline passed, so the money goes back to the trader", back.hash);
    this.#store.update(deal, { lastLedger: back.ledger });
    this.#late = { deal, deadline, phase: await this.#reread(deal) };
  }

  /** Checks for news from Stellar: a release rings the farmer's phone and credits the practice bank. */
  async poll() {
    await this.#countMoney().catch(this.#onError);
    if (this.#store.state.deals.length === 0) return;
    await this.#settle();
    const page = await this.#payments(this.#paid);
    for (const p of page.events) this.#bank.credit(p.eventId, p.payoutId, p.amount);
    this.#paid = page.cursor;
    await this.#ringer.poll();
  }

  /** Someone has looked in the last minute. */
  watched = () => Date.now() - this.#touched < LOOKING;
  /** Left alone for an hour, or opened and never used. */
  over = (now = Date.now()) => now - this.#touched > FORGET || (this.#used.calls === 0 && now - this.#began > UNUSED);

  view() {
    this.#touched = Date.now();
    const live = this.#answers.live && this.#used.ai < MOST.ai;
    const deal = this.#deal, said = this.#said;
    return {
      examples: { farmer: this.sample.say("farmer"), same: this.sample.say("trader-again"), different: this.sample.say("trader-first") },
      ai: { live, ...(this.#source ? { last: this.#source } : {}) },
      ready: this.#trader !== undefined,
      busy: this.#busy ?? (this.#unsure ? "Asking Stellar what happened to the last step" : null),
      problem: this.#problem ?? null,
      deal: deal ? {
        number: deal.number,
        phase: this.#phase,
        matched: deal.traderTerms !== undefined,
        total: money(total(deal.terms)),
        backAfter: sayDate(new Date((deal.refundAfter + 3600) * 1000 - 1000).toISOString().slice(0, 10)),
        rows: FIELDS.map((f) => ({
          label: label[f], farmer: show(f, deal.terms), trader: said ? show(f, said.terms) : null, differs: said?.wrong.includes(f) ?? false,
        })),
      } : null,
      late: this.#late ? { number: this.#late.deal.number, spoken: digits(this.#late.deal.number), phase: this.#late.phase, deadline: this.#late.deadline, total: money(total(this.#late.deal.terms)) } : null,
      /** Every deal the trader has opened, newest first. */
      deals: this.#store.state.deals.filter((d) => d.traderTerms !== undefined && d !== this.#late?.deal).reverse().map((d) => ({
        number: d.number, what: `${show("quantity", d.terms)} of ${d.terms.item}`, total: money(total(d.terms)), day: sayDate(d.terms.deliverBy),
        phase: d === deal ? this.#phase : (this.#before.get(d.id) ?? "Open"), current: d === deal,
      })),
      /** The visitor plays both people, so the app can offer to fill in what the farmer said. */
      agreed: deal ? { ...deal.terms } : null,
      wallet: this.#wallet() ? { address: this.#wallet()!, kind: this.#passkey ? "fingerprint" as const : "test key" as const, money: this.#balance?.wallet === this.#wallet() ? money(Number(this.#balance!.naira)) : null } : null,
      linked: this.#linked ? { name: this.#bank.lookup(this.#linked)!.name, ending: this.#linked.slice(-3) } : null,
      canFund: this.#used.funds < MOST.funds,
      canMiss: !this.#late && this.#used.late < MOST.late,
      lockedBy: this.#lockedBy ?? null,
      ring: this.#ring ?? null,
      phone: this.#real ? { address: this.#real.address, onTheLine: Date.now() - this.#lastHeard < ON_THE_LINE, steps: [...this.#steps] } : null,
      bank: money(Number(["0000000101", "0000000102"].reduce((sum, a) => sum + this.#bank.balance(a), 0n) / NAIRA)),
      log: this.#log,
      contractId: this.#ground.chain.contractId,
    };
  }
}
export type View = ReturnType<Visit["view"]>;

const REASON: Record<string, string> = {
  "auth error": "Only the trader can approve this",
  "contract error 4": "The money is already locked, so this cannot change",
  "contract error 11": "The deadline has not passed",
};
