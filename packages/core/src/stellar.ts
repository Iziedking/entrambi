// Everything that talks to Stellar.
import {
  Address, authorizeEntry, Contract, encodeMuxedAccount, encodeMuxedAccountToAddress, Keypair, nativeToScVal, Operation,
  rpc, scValToNative, StrKey, TransactionBuilder, xdr,
} from "@stellar/stellar-sdk";
import type { Chain } from "./desk.ts";
import type { FetchReleases } from "./ring.ts";
import type { OnChain } from "./status.ts";

export const TESTNET = { rpcUrl: "https://soroban-testnet.stellar.org", passphrase: "Test SDF Network ; September 2015" };
export const txLink = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

/** Ways to pass each kind of value to a contract. */
export const V = {
  addr: (a: string) => Address.fromString(a).toScVal(),
  u64: (n: bigint | number | string) => nativeToScVal(BigInt(n), { type: "u64" }),
  i128: (n: bigint) => nativeToScVal(n, { type: "i128" }),
  bytes: (b: Uint8Array) => nativeToScVal(b),
};
/** One address that carries both the account and the farmer's number. */
export const tagged = (account: string, id: bigint | string) => encodeMuxedAccountToAddress(encodeMuxedAccount(account, String(id)));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isBusy = (e: unknown) => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  return code === -32004 || /queue full|retry later|\b(429|502|503|504)\b/i.test(String(message));
};
/** One stuck request would hold up every deal behind it, so each gets this long. */
const WAIT_MS = 10_000;
const isSlow = (e: unknown) => /timeout/i.test(String((e as { message?: unknown } | null)?.message));
/** The public server keeps about a week of events. This is its answer when our place is older. */
export const isTooOld = (e: unknown) => /startLedger must be within the ledger range/.test((e as { message?: string } | null)?.message ?? "");

/** For calls that change nothing, so repeating them is safe. */
async function patient<T>(call: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await call(); } catch (e) {
      if (!(isBusy(e) || isSlow(e)) || i >= 4) throw e;
      await sleep(500 * 2 ** i);
    }
  }
}

/** A refusal by the contract. `code` is its error number. */
export class Refused extends Error {
  readonly code: number | undefined;
  readonly hash: string | undefined;
  constructor(message: string, code?: number, hash?: string) {
    super(message);
    this.code = code;
    this.hash = hash;
  }
}

/** A transaction was sent and its result never came back. It may still have worked, so read Stellar before trying again. */
export class NoAnswer extends Error {
  readonly hash: string;
  constructor(hash: string, cause?: unknown) {
    super(`no result yet for ${hash}`, { cause });
    this.hash = hash;
  }
}

/** Money from the contract to the bank, with the farmer's number. */
export interface Payment { eventId: string; payoutId: bigint; amount: bigint }

export interface Done { hash: string; ledger: number; value: unknown }

const BAD_SEQUENCE = -5;
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const resultCode = (sent: rpc.Api.SendTransactionResponse) =>
  sent.errorResult ? Buffer.from(sent.errorResult.toXdr("base64"), "base64").readInt32BE(8) : 0;

export class Network {
  readonly passphrase: string;
  readonly server: rpc.Server;
  /** The ledger of this process's newest write. Older answers are out of date. */
  #newest = 0;
  readonly #turns = new Map<string, Promise<void>>();
  constructor(o: { rpcUrl: string; passphrase: string; wait?: number } = TESTNET) {
    this.passphrase = o.passphrase;
    this.server = new rpc.Server(o.rpcUrl, { timeout: o.wait ?? WAIT_MS });
  }

  /** Public servers can be a little behind each other, so an old answer is asked again. */
  async simulate(tx: Parameters<rpc.Server["simulateTransaction"]>[0], minLedger = 0) {
    const need = Math.max(minLedger, this.#newest);
    for (let i = 0; ; i++) {
      const sim = await patient(() => this.server.simulateTransaction(tx));
      if (sim.latestLedger >= need) return sim;
      if (i >= 4) throw new Error(`the server is behind: ledger ${sim.latestLedger}, need ${need}`);
      await sleep(600);
    }
  }

  async builder(source: string, fee: string) {
    const account = await patient(() => this.server.getAccount(source));
    return new TransactionBuilder(account, { fee, networkPassphrase: this.passphrase }).setTimeout(120);
  }

  /** Sends and waits. One at a time for each source account, because each transaction uses up its next number. */
  submit(source: string, make: () => Promise<Parameters<rpc.Server["sendTransaction"]>[0]>) {
    const turn = (this.#turns.get(source) ?? Promise.resolve()).then(() => this.#send(make));
    this.#turns.set(source, turn.then(() => {}, () => {}));
    return turn;
  }

  /** Builds again only if the server had an old account number, which means it was not accepted. */
  async #send(make: () => Promise<Parameters<rpc.Server["sendTransaction"]>[0]>) {
    for (let i = 0; ; i++) {
      const tx = await make(), hash = hex(tx.hash());
      const lost = (e: unknown): never => { throw new NoAnswer(hash, e); };
      // Without an answer it may still have arrived, so look for it and never send another.
      const sent = await this.server.sendTransaction(tx).catch((e: unknown) => (isSlow(e) ? null : lost(e)));
      if (sent?.status === "ERROR" && resultCode(sent) === BAD_SEQUENCE && i < 5) { await sleep(2500); continue; }
      if (sent && sent.status !== "PENDING" && sent.status !== "DUPLICATE") throw new Error(`not accepted: ${sent.status} ${resultCode(sent)}`);
      const done = await patient(() => this.server.pollTransaction(hash, { attempts: 60 })).catch(lost);
      if (done.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new NoAnswer(hash);
      this.#newest = Math.max(this.#newest, done.ledger);
      return { hash, done };
    }
  }

  /** Runs one operation. `payer` pays the fee; `signers` approve what they must. */
  async run(op: ReturnType<typeof Operation.invokeHostFunction>, payer: Keypair, signers: Keypair[] = []): Promise<Done> {
    const draft = (await this.builder(payer.publicKey(), "10000000")).addOperation(op).build();
    const sim = await this.simulate(draft);
    if (rpc.Api.isSimulationError(sim)) {
      const code = /Error\(Contract, #(\d+)\)/.exec(sim.error)?.[1];
      throw new Refused(sim.error.split("\n")[0]!, code === undefined ? undefined : Number(code));
    }
    const { sequence } = await patient(() => this.server.getLatestLedger());
    const auth = await Promise.all((sim.result?.auth ?? []).map((entry) => {
      if (entry.credentials.type === "sorobanCredentialsSourceAccount") return entry;
      if (entry.credentials.type !== "sorobanCredentialsAddress" && entry.credentials.type !== "sorobanCredentialsAddressV2") throw new Error("unexpected kind of approval");
      const who = Address.fromScAddress(entry.credentials.value.address).toString();
      const key = signers.find((k) => k.publicKey() === who);
      if (!key) throw new Error(`no key for ${who}`);
      return authorizeEntry(entry, key, sequence + 60, this.passphrase);
    }));
    const built = rpc.assembleTransaction(draft, sim).build();
    const first = built.operations[0]!;
    const ready = auth.length > 0 && first.type === "invokeHostFunction" ? Operation.invokeHostFunction({ func: first.func, auth }) : op;
    const { hash, done } = await this.submit(payer.publicKey(), async () => {
      const tx = (await this.builder(payer.publicKey(), built.fee)).addOperation(ready).setSorobanData(sim.transactionData.build()).build();
      tx.sign(payer);
      return tx;
    });
    if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Refused("failed on Stellar", undefined, hash);
    return { hash, ledger: done.ledger, value: done.returnValue && scValToNative(done.returnValue) };
  }

  /** What a contract call needs approved, before anyone has signed. Nothing is sent. */
  async approvals(contractId: string, fn: string, args: xdr.ScVal[], source: string) {
    const sim = await this.simulate((await this.builder(source, "100")).addOperation(new Contract(contractId).call(fn, ...args)).build());
    if (rpc.Api.isSimulationError(sim)) throw new Refused(sim.error.split("\n")[0]!);
    return sim.result?.auth ?? [];
  }

  /** Sends one operation that others have already approved. `payer` only pays the fee, up to `maxFee`. */
  async relay(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[], payer: Keypair, maxFee = 10_000_000n): Promise<Done> {
    if (auth.some((e) => e.credentials.type === "sorobanCredentialsSourceAccount")) throw new Error("the fee payer approves nothing");
    const op = Operation.invokeHostFunction({ func, auth });
    const draft = (await this.builder(payer.publicKey(), "10000")).addOperation(op).build();
    const sim = await this.simulate(draft);
    if (rpc.Api.isSimulationError(sim)) throw new Refused(sim.error.split("\n")[0]!);
    if (BigInt(sim.minResourceFee) > maxFee) throw new Error("the fee is too high");
    const { fee } = rpc.assembleTransaction(draft, sim).build();
    const { hash, done } = await this.submit(payer.publicKey(), async () => {
      const tx = (await this.builder(payer.publicKey(), fee)).addOperation(op).setSorobanData(sim.transactionData.build()).build();
      tx.sign(payer);
      return tx;
    });
    if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Refused("failed on Stellar", undefined, hash);
    return { hash, ledger: done.ledger, value: done.returnValue && scValToNative(done.returnValue) };
  }

  /** The hash of the code that a contract runs, read from Stellar. Null if there is none. */
  async codeOf(contractId: string): Promise<string | null> {
    const { entries } = await patient(() => this.server.getLedgerEntries(new Contract(contractId).getFootprint()));
    const data = entries[0]?.val;
    if (data?.type !== "contractData" || data.contractData.val.type !== "scvContractInstance") return null;
    const { executable } = data.contractData.val.value;
    return executable.type === "contractExecutableWasm" ? hex(executable.wasmHash.toBytes()) : null;
  }

  invoke(contractId: string, fn: string, args: xdr.ScVal[], payer: Keypair, signers: Keypair[] = []) {
    return this.run(new Contract(contractId).call(fn, ...args), payer, signers);
  }

  /** Reads from a contract. Nothing is sent. */
  async read(contractId: string, fn: string, args: xdr.ScVal[], source: string, minLedger = 0): Promise<{ value: unknown; ledger: number }> {
    const tx = (await this.builder(source, "100")).addOperation(new Contract(contractId).call(fn, ...args)).build();
    const sim = await this.simulate(tx, minLedger);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error.split("\n")[0]);
    if (!sim.result) throw new Error("no answer");
    return { value: scValToNative(sim.result.retval), ledger: sim.latestLedger };
  }
}

/**
 * Why an account must not receive payouts, or null if it is fine. A payment to
 * the issuer destroys the money. An account that cannot hold the token makes
 * the release fail.
 */
export async function payoutProblem(net: Network, o: { payout: string; token: string; issuer: string; source: string }): Promise<string | null> {
  if (!StrKey.isValidEd25519PublicKey(o.payout)) return "it is not an ordinary Stellar account";
  if (o.payout === o.issuer) return "it is the issuer, so the money would be destroyed";
  try {
    const { value } = await net.read(o.token, "authorized", [V.addr(o.payout)], o.source);
    if (value !== true) return "it is not allowed to hold the token";
    await net.read(o.token, "balance", [V.addr(o.payout)], o.source);
    return null;
  } catch {
    return "it cannot hold the token";
  }
}

/** The contract as our server uses it. `line` can record a deal and name the trader, and nothing else. */
export class StellarChain implements Chain {
  readonly net: Network;
  readonly contractId: string;
  readonly passphrase: string;
  readonly payout: string;
  readonly #payers: Keypair[];
  #next = 0;
  #opening: Promise<unknown> = Promise.resolve();
  readonly #line: Keypair;
  constructor(o: { net: Network; contractId: string; payout: string; payers: Keypair[]; line: Keypair }) {
    this.net = o.net;
    this.contractId = o.contractId;
    this.passphrase = o.net.passphrase;
    this.payout = o.payout;
    this.#payers = o.payers;
    this.#line = o.line;
  }

  /** Accounts that pay network fees take turns, so callers do not wait for each other. */
  payer(): Keypair {
    this.#next = (this.#next + 1) % this.#payers.length;
    return this.#payers[this.#next]!;
  }

  /**
   * One at a time. The contract hands out the next number, and a transaction
   * must say beforehand which record it writes, so two at once would clash.
   */
  open(d: { payoutId: bigint; amount: bigint; termsHash: Uint8Array; refundAfter: number; payout?: string }) {
    const mine = this.#opening.then(() => this.#open(d));
    this.#opening = mine.catch(() => {});
    return mine;
  }

  async #open(d: { payoutId: bigint; amount: bigint; termsHash: Uint8Array; refundAfter: number; payout?: string }) {
    const args = [V.addr(d.payout ?? this.payout), V.u64(d.payoutId), V.i128(d.amount), V.bytes(d.termsHash), V.u64(d.refundAfter)];
    const done = await this.net.invoke(this.contractId, "open", args, this.payer(), [this.#line]);
    return { id: String(done.value), ledger: done.ledger, hash: done.hash };
  }

  nameBuyer(id: string, wallet: string) {
    return this.net.invoke(this.contractId, "name_buyer", [V.u64(id), V.addr(wallet)], this.payer(), [this.#line]);
  }

  async readDeal(id: string, minLedger: number) {
    const [{ value, ledger }, head] = await Promise.all([
      this.net.read(this.contractId, "get", [V.u64(id)], this.payer().publicKey(), minLedger),
      patient(() => this.net.server.getLatestLedger()),
    ]);
    return { deal: value as OnChain, ledger, now: Number(head.closeTime) };
  }

  /** New `released` events. Starts from `firstLedger` when there is no saved place. */
  releases(firstLedger: number): FetchReleases {
    return async (cursor) => {
      const filters = [{ type: "contract" as const, contractIds: [this.contractId] }];
      const page = await patient(() => this.net.server.getEvents(cursor ? { filters, cursor, limit: 100 } : { filters, startLedger: firstLedger, limit: 100 }));
      const events = page.events.flatMap((e) => {
        const [name, id] = e.topic.map((t) => scValToNative(t) as unknown);
        return name === "released" ? [{ eventId: e.id, dealId: String(id), ledger: e.ledger }] : [];
      });
      return { events, cursor: page.cursor };
    };
  }

  /** Payments from our contract to the payout account, with the farmer's number. The simulated bank reads these. */
  payments(token: string, firstLedger: number): (cursor: string | undefined) => Promise<{ events: Payment[]; cursor: string }> {
    return async (cursor) => {
      const filters = [{ type: "contract" as const, contractIds: [token] }];
      const page = await patient(() => this.net.server.getEvents(cursor ? { filters, cursor, limit: 100 } : { filters, startLedger: firstLedger, limit: 100 }));
      return { events: page.events.flatMap((e) => this.#payment(e)), cursor: page.cursor };
    };
  }

  #payment(e: rpc.Api.EventResponse): Payment[] {
    const [name, from, to] = e.topic.map((t) => scValToNative(t) as unknown);
    const value = scValToNative(e.value) as { amount?: bigint; to_muxed_id?: bigint } | bigint;
    if (name !== "transfer" || from !== this.contractId || to !== this.payout || typeof value !== "object" || value.to_muxed_id === undefined) return [];
    return [{ eventId: e.id, payoutId: BigInt(value.to_muxed_id), amount: BigInt(value.amount ?? 0n) }];
  }
}

/**
 * What the trader signs. Amount, fingerprint and deadline come from the
 * trader's own words, so a deal our server recorded wrongly cannot be locked.
 */
export const lockArgs = (o: { id: string; buyer: string; payout: string; payoutId: string; amount: bigint; termsHash: Uint8Array; refundAfter: number }) =>
  [V.u64(o.id), V.addr(o.buyer), V.addr(o.payout), V.u64(o.payoutId), V.i128(o.amount), V.bytes(o.termsHash), V.u64(o.refundAfter)];
