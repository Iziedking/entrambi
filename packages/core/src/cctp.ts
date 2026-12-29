// USDC from another chain. Circle's CCTP destroys it there and makes the same
// amount on Stellar. Nobody holds it on the way, and the payment itself names
// the only Stellar wallet that can receive it.
import { StrKey } from "@stellar/stellar-sdk";
import testnet from "../../../deployments/testnet.json" with { type: "json" };

export interface Chain { name: string; chainId: number; domain: number; usdc: Hex; rpc: string; explorer: string; coin: { name: string; symbol: string; decimals: number }; fee: boolean }
export type Hex = `0x${string}`;
const ETHER = { name: "Ether", symbol: "ETH", decimals: 18 };
/** Test networks only. Domains and addresses are from Circle's documentation. */
export const CHAINS = {
  arc: { name: "Arc", chainId: 5042002, domain: 26, usdc: "0x3600000000000000000000000000000000000000", rpc: "https://rpc.testnet.arc.io", explorer: "https://explorer.testnet.arc.io", coin: { name: "USDC", symbol: "USDC", decimals: 18 }, fee: false },
  base: { name: "Base", chainId: 84532, domain: 6, usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", rpc: "https://sepolia.base.org", explorer: "https://base-sepolia.blockscout.com", coin: ETHER, fee: true },
  arbitrum: { name: "Arbitrum", chainId: 421614, domain: 3, usdc: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d", rpc: "https://sepolia-rollup.arbitrum.io/rpc", explorer: "https://sepolia.arbiscan.io", coin: ETHER, fee: true },
  ethereum: { name: "Ethereum", chainId: 11155111, domain: 0, usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", rpc: "https://ethereum-sepolia-rpc.publicnode.com", explorer: "https://sepolia.etherscan.io", coin: ETHER, fee: true },
} as const satisfies Record<string, Chain>;
export type ChainName = keyof typeof CHAINS;
export const isChain = (name: unknown): name is ChainName => typeof name === "string" && Object.hasOwn(CHAINS, name);

/** Circle's contract that takes USDC on every chain above. */
export const MESSENGER = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";
export const { forwarder: FORWARDER, domain: STELLAR_DOMAIN } = testnet.cctp;
const APPROVE = "095ea7b3", BURN_WITH_HOOK = "779b432d";
const FAST = 1000, HEADER = 148, HOOK = HEADER + 228;

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const word = (n: bigint | number) => n.toString(16).padStart(64, "0");
const address = (a: Hex) => a.slice(2).toLowerCase().padStart(64, "0");
const forwarder = hex(StrKey.decodeContract(FORWARDER));

/** USDC has six decimals there. A small fee is added where Circle takes one, so the full price arrives. */
export function burnOf(chain: Chain, price: number) {
  const most = BigInt(price) * 1_000_000n, maxFee = chain.fee ? most / 1000n : 0n;
  return { units: most + maxFee, maxFee };
}

/** Names the one Stellar wallet that Circle's contract pays. */
export function hookFor(wallet: string): string {
  if (!StrKey.isValidEd25519PublicKey(wallet)) throw new Error("not a Stellar address");
  const to = hex(new TextEncoder().encode(wallet));
  return "0".repeat(48) + (0).toString(16).padStart(8, "0") + (to.length / 2).toString(16).padStart(8, "0") + to;
}

export interface Call { to: Hex; data: Hex }
export const allowCall = (chain: Chain, units: bigint): Call => ({ to: chain.usdc, data: `0x${APPROVE}${address(MESSENGER)}${word(units)}` });
/** Sends USDC to one Stellar wallet. Circle's contract on Stellar must be named twice, or the money is stuck. */
export function burnCall(chain: Chain, price: number, wallet: string): Call {
  const { units, maxFee } = burnOf(chain, price), hook = hookFor(wallet), size = hook.length / 2;
  const args = [word(units), word(STELLAR_DOMAIN), forwarder, address(chain.usdc), forwarder, word(maxFee), word(FAST), word(8 * 32), word(size), hook.padEnd(Math.ceil(size / 32) * 64, "0")];
  return { to: MESSENGER, data: `0x${BURN_WITH_HOOK}${args.join("")}` };
}

/** What Circle signed, read from the message itself. Null if it is not for a wallet on Stellar. */
export function readMessage(message: string): { from: number; wallet: string; units: bigint } | null {
  if (!/^0x([0-9a-f]{2})+$/i.test(message)) return null;
  const b = Uint8Array.from(message.slice(2).match(/../g)!, (x) => parseInt(x, 16)), v = new DataView(b.buffer);
  if (b.length <= HOOK + 32 || v.getUint32(8) !== STELLAR_DOMAIN || hex(b.slice(HEADER + 36, HEADER + 68)) !== forwarder) return null;
  const big = (at: number) => BigInt(`0x${hex(b.slice(at, at + 32))}`), size = v.getUint32(HOOK + 28);
  const wallet = new TextDecoder().decode(b.slice(HOOK + 32, HOOK + 32 + size));
  return StrKey.isValidEd25519PublicKey(wallet) ? { from: v.getUint32(4), wallet, units: big(HEADER + 68) - big(HEADER + 164) } : null;
}

const SERVICE = "https://iris-api-sandbox.circle.com/v2/messages";
/** Circle's signature for a payment made on another chain, or null while it is not ready. */
export async function signedBurn(domain: number, hash: string, ask: typeof fetch = fetch): Promise<{ message: Hex; attestation: Hex; forwardTxHash?: string } | null> {
  const res = await ask(`${SERVICE}/${domain}?transactionHash=${hash}`, { signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Circle answered ${res.status}`);
  const { messages } = (await res.json()) as { messages?: { status: string; message: Hex; attestation: Hex; forwardTxHash?: string }[] };
  return messages?.find((m) => m.status === "complete") ?? null;
}
