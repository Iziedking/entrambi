// Payments that start on another chain and settle on Stellar. The buyer pays
// there, Circle signs that the USDC is gone, and Circle's contract on Stellar
// pays the buyer's Stellar wallet. We only carry the signed message, which
// names that wallet, so we cannot send the money anywhere else.
import { Operation, nativeToScVal, type Asset, type Keypair } from "@stellar/stellar-sdk";
import { createPublicClient, createWalletClient, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { allowCall, burnCall, burnOf, CHAINS, FORWARDER, readMessage, signedBurn, type Call, type ChainName, type Hex } from "@entrambi/core/cctp";
import { V, type Network } from "@entrambi/core/stellar";
import { buyUsdc, classic } from "@entrambi/testnet";
import testnet from "../../../deployments/testnet.json" with { type: "json" };
import { Sorry } from "./visit.ts";

const ARC = CHAINS.arc, UNIT = 1_000_000n;
/** The practice buyer's wallet is filled again below this, by this much, in test USDC. */
const LOW = 150n, MORE = 400n;
const HOLDS = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)"]);
const bytes = (hex: string) => V.bytes(Buffer.from(hex.slice(2), "hex"));
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });

interface Practice { net: Network; till: Keypair; usdc: Asset; token: string; fill(): Promise<void>; key: Hex }

/** A wallet on Arc's test network that plays a buyer from another chain. */
export class PracticeBuyer {
  readonly #o: Practice;
  readonly #chain = { id: ARC.chainId, name: ARC.name, nativeCurrency: ARC.coin, rpcUrls: { default: { http: [ARC.rpc] } } };
  readonly #see = createPublicClient({ chain: this.#chain, transport: http(undefined, { timeout: 10_000 }) });
  readonly address: Hex;
  #filling: Promise<void> | undefined;
  #turn: Promise<unknown> = Promise.resolve();
  constructor(o: Practice) {
    this.#o = o;
    this.address = privateKeyToAccount(o.key).address;
  }

  #balance = () => this.#see.readContract({ address: ARC.usdc, abi: HOLDS, functionName: "balanceOf", args: [this.address] });

  /** Test USDC goes from Stellar to Arc the same way, so nobody has to visit a faucet. */
  stock(): Promise<void> {
    return this.#filling ??= this.#stock().finally(() => { this.#filling = undefined; });
  }

  async #stock() {
    const before = await this.#balance();
    if (before >= LOW * UNIT) return;
    const { net, till, usdc, token, fill } = this.#o, me = till.publicKey(), units = MORE * 10_000_000n, { domain, messenger } = testnet.cctp;
    await fill();
    const bought = await classic(net, till, [Operation.changeTrust({ asset: usdc }), buyUsdc({ usdc, to: me, amount: String(MORE), till: me })]);
    if (!bought.ok) throw new Error("could not buy test USDC for the practice buyer");
    const fees = (await (await fetch(`https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/${domain}/${ARC.domain}?forward=true`, { signal: AbortSignal.timeout(8000) })).json()) as { forwardFee: { high: number } }[];
    const { sequence } = await net.server.getLatestLedger(), fee = BigInt(fees[0]!.forwardFee.high) * 20n; // twice the price, in Stellar's seven decimals
    await net.invoke(token, "approve", [V.addr(me), V.addr(messenger), V.i128(units), u32(sequence + 1000)], till);
    await net.invoke(messenger, "deposit_for_burn_with_hook", [
      V.addr(me), V.i128(units), u32(ARC.domain), bytes(`0x${this.address.slice(2).padStart(64, "0")}`), V.addr(token), bytes(`0x${"0".repeat(64)}`), V.i128(fee), u32(1000),
      V.bytes(Buffer.concat([Buffer.from("cctp-forward"), Buffer.alloc(20)])),
    ], till);
    for (let i = 0; i < 60 && (await this.#balance()) <= before; i++) await new Promise((r) => setTimeout(r, 2000));
  }

  /** Pays from Arc to one Stellar wallet. One at a time, because the wallet numbers its transactions. */
  pay(price: number, wallet: string): Promise<{ chain: ChainName; hash: string }> {
    const mine = this.#turn.then(() => this.#pay(price, wallet));
    this.#turn = mine.catch(() => {});
    return mine;
  }

  async #pay(price: number, wallet: string) {
    const { units } = burnOf(ARC, price), call = burnCall(ARC, price, wallet);
    const short = async () => (await this.#balance()) < units + UNIT;
    // After a first start it is still being filled, which takes about half a minute.
    if (await short()) {
      await this.stock();
      if (await short()) throw new Sorry("The practice wallet on Arc is being filled again. Please try in a minute.");
    }
    const account = privateKeyToAccount(this.#o.key), from = createWalletClient({ account, chain: this.#chain, transport: http(undefined, { timeout: 10_000 }) });
    const send = async (c: Call) => {
      const hash = await from.sendTransaction(c);
      if ((await this.#see.waitForTransactionReceipt({ hash, timeout: 30_000 })).status !== "success") throw new Error("a payment failed on Arc");
      return hash;
    };
    const allowed = await this.#see.readContract({ address: ARC.usdc, abi: HOLDS, functionName: "allowance", args: [this.address, call.to] });
    if (allowed < units) await send(allowCall(ARC, 1_000_000n * UNIT));
    const hash = await send(call);
    void this.stock().catch(() => {});
    return { chain: "arc" as const, hash };
  }
}

export interface Landed { hash: string | null; units: bigint }

/**
 * Finishes a payment from another chain. Null while Circle has not signed yet.
 * It is safe to ask again: Circle's contract accepts each message once.
 */
export async function land(o: { net: Network; payer: Keypair; token: string; chain: ChainName; hash: string; wallet: string; signed?: typeof signedBurn }): Promise<Landed | null> {
  const { net, payer, wallet } = o, { domain } = CHAINS[o.chain], signed = await (o.signed ?? signedBurn)(domain, o.hash);
  if (!signed) return null;
  const said = readMessage(signed.message);
  if (!said || said.from !== domain || said.wallet !== wallet) throw new Sorry("That payment is for another wallet.");
  try {
    const { hash } = await net.invoke(FORWARDER, "mint_and_forward", [bytes(signed.message), bytes(signed.attestation)], payer);
    return { hash, units: said.units };
  } catch (e) {
    // Anyone may carry the message, so it may have arrived already.
    const { value } = await net.read(o.token, "balance", [V.addr(wallet)], payer.publicKey());
    if (BigInt(value as bigint) >= said.units * 10n) return { hash: null, units: said.units };
    throw e;
  }
}
