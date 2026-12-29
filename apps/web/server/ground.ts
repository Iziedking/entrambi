// The accounts and the contracts that every demo visitor shares. Made once on
// the test network and kept in a file, so a restart uses the same ones.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { Asset, Keypair, Operation, type xdr } from "@stellar/stellar-sdk";
import { Network, StellarChain, V } from "@entrambi/core/stellar";
import { generatePrivateKey } from "viem/accounts";
import type { Hex, signedBurn } from "@entrambi/core/cctp";
import { accounts, buyUsdc, classic, deploy, refill, testNaira } from "@entrambi/testnet";
import testnet from "../../../deployments/testnet.json" with { type: "json" };
import { PracticeBuyer } from "./travel.ts";

const PAYERS = ["payer1", "payer2", "payer3"] as const;
/** Each contract holds one kind of money, so USDC has its own copy of the same code. */
interface Saved { keys: Record<string, string>; token: string; contractId: string; usdc?: { contractId: string }; arc?: Hex }
const USDC = new Asset(testnet.usdc.code, testnet.usdc.issuer);
/** In test XLM, with seven decimals. */
const LOW = 2_000n * 10_000_000n;

/** One kind of test money, and the contract that holds it. */
export interface Money {
  chain: StellarChain;
  asset: Asset;
  token: string;
  /** Pays for what a practice wallet receives, and signs for it. */
  giver: Keypair;
  gift(to: string, amount: string): xdr.Operation;
}

export interface Ground extends Pick<Money, "chain" | "asset" | "token"> {
  net: Network;
  /** Our server's own key on the contract. The demo uses it to attack. */
  line: Keypair;
  issuer: Keypair;
  wasmHash: string;
  usdc: Money & { fill(): Promise<void> };
  /** Plays a buyer who pays from another chain. */
  abroad: Pick<PracticeBuyer, "pay" | "stock">;
  /** Tests answer in place of Circle. */
  signedBurn?: typeof signedBurn;
}

export async function prepareGround(path: string): Promise<Ground> {
  const net = new Network(), saved = withArc(path, await withUsdc(net, path, read(path) ?? (await make(net, path))));
  const key = (name: string) => Keypair.fromSecret(saved.keys[name]!), line = key("line"), issuer = key("issuer"), till = key("till");
  const chainFor = (contractId: string) => new StellarChain({ net, contractId, payout: key("bank").publicKey(), payers: PAYERS.map(key), line });
  const chain = chainFor(saved.contractId), usdcChain = chainFor(saved.usdc.contractId), token = testnet.usdc.contractId;
  // Both fail if the test network was reset.
  await Promise.all([[saved.token, saved.contractId], [token, saved.usdc.contractId]].map(([t, c]) => net.read(t!, "balance", [V.addr(c!)], chain.payer().publicKey())));
  let filling: Promise<void> | undefined;
  const fill = async () => {
    if ((await net.server.getAccountEntry(till.publicKey())).balance < LOW) await (filling ??= refill(net, till.publicKey()).finally(() => { filling = undefined; }));
  };
  return {
    net, chain, line, issuer, asset: new Asset("tNGN", issuer.publicKey()), token: saved.token, wasmHash: testnet.wasmHash,
    abroad: new PracticeBuyer({ net, till, usdc: USDC, token, fill, key: saved.arc }),
    usdc: { chain: usdcChain, asset: USDC, token, giver: till, fill, gift: (to, amount) => buyUsdc({ usdc: USDC, to, amount, till: till.publicKey() }) },
  };
}

function read(path: string): Saved | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Saved;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; // a damaged file is not replaced
    return null;
  }
}

/** Written beside the old file first, so a crash never leaves half a file. */
function save<T extends Saved>(path: string, saved: T): T {
  writeFileSync(`${path}.new`, JSON.stringify(saved), { mode: 0o600 });
  renameSync(`${path}.new`, path);
  return saved;
}

async function make(net: Network, path: string): Promise<Saved> {
  const who = await accounts(net, [...PAYERS, "line", "issuer", "bank"]);
  const { token } = await testNaira(net, who.issuer, [who.bank], who.payer1);
  const made = await deploy(net, testnet.wasmHash, token, who.line.publicKey(), who.payer1);
  return save(path, { keys: Object.fromEntries(Object.entries(who).map(([name, k]) => [name, k.secret()])), token, contractId: String(made.value) });
}

/** Adds what USDC needs. A file from before USDC keeps everything it had. */
async function withUsdc(net: Network, path: string, saved: Saved): Promise<Saved & { usdc: { contractId: string } }> {
  if (saved.usdc) return { ...saved, usdc: saved.usdc };
  const key = (name: string) => Keypair.fromSecret(saved.keys[name]!);
  const [{ till }, trust] = await Promise.all([accounts(net, ["till"]), classic(net, key("bank"), [Operation.changeTrust({ asset: USDC })])]);
  if (!trust.ok) throw new Error("the practice account could not add test USDC");
  const made = await deploy(net, testnet.wasmHash, testnet.usdc.contractId, key("line").publicKey(), key("payer1"));
  return save(path, { ...saved, keys: { ...saved.keys, till: till.secret() }, usdc: { contractId: String(made.value) } });
}

/** The practice buyer's key on Arc's test network. */
const withArc = <T extends Saved>(path: string, saved: T): T & { arc: Hex } => (saved.arc ? { ...saved, arc: saved.arc } : save(path, { ...saved, arc: generatePrivateKey() }));
