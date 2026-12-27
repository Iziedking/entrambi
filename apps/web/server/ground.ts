// The accounts and the contract that every demo visitor shares. Made once on
// the test network and kept in a file, so a restart uses the same ones.
import { readFileSync, writeFileSync } from "node:fs";
import { Asset, Keypair } from "@stellar/stellar-sdk";
import { Network, StellarChain, V } from "@entrambi/core/stellar";
import { accounts, deploy, testNaira } from "@entrambi/testnet";
import testnet from "../../../deployments/testnet.json" with { type: "json" };

const PAYERS = ["payer1", "payer2", "payer3"] as const;
interface Saved { keys: Record<string, string>; token: string; contractId: string }

export interface Ground {
  net: Network;
  chain: StellarChain;
  /** Our server's own key on the contract. The demo uses it to attack. */
  line: Keypair;
  issuer: Keypair;
  asset: Asset;
  token: string;
  wasmHash: string;
}

export async function prepareGround(path: string): Promise<Ground> {
  const net = new Network(), saved = read(path) ?? (await make(net, path));
  const key = (name: string) => Keypair.fromSecret(saved.keys[name]!);
  const line = key("line"), issuer = key("issuer");
  const chain = new StellarChain({ net, contractId: saved.contractId, payout: key("bank").publicKey(), payers: PAYERS.map(key), line });
  await net.read(saved.token, "balance", [V.addr(saved.contractId)], chain.payer().publicKey()); // fails if the test network was reset
  return { net, chain, line, issuer, asset: new Asset("tNGN", issuer.publicKey()), token: saved.token, wasmHash: testnet.wasmHash };
}

function read(path: string): Saved | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Saved;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; // a damaged file is not replaced
    return null;
  }
}

async function make(net: Network, path: string): Promise<Saved> {
  const who = await accounts(net, [...PAYERS, "line", "issuer", "bank"]);
  const { token } = await testNaira(net, who.issuer, [who.bank], who.payer1);
  const made = await deploy(net, testnet.wasmHash, token, who.line.publicKey(), who.payer1);
  const saved: Saved = {
    keys: Object.fromEntries(Object.entries(who).map(([name, k]) => [name, k.secret()])),
    token, contractId: String(made.value),
  };
  writeFileSync(path, JSON.stringify(saved), { mode: 0o600 });
  return saved;
}
