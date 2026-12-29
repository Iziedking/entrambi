// The buyer's own wallet on another chain, such as MetaMask. The page builds
// the payment itself, and it can only arrive at this browser's Stellar wallet.
import { allowCall, burnCall, burnOf, CHAINS, MESSENGER, type Call, type ChainName, type Hex } from "@entrambi/core/cctp";
import { Problem } from "../api.ts";

interface Provider { request(ask: { method: string; params?: unknown[] }): Promise<unknown> }
const BALANCE = "0x70a08231", ALLOWANCE = "0xdd62ed3e", UNKNOWN_CHAIN = 4902;
const word = (a: string) => a.slice(2).toLowerCase().padStart(64, "0");
const code = (e: unknown) => (e as { code?: number }).code;

/** Pays once from the buyer's wallet, and gives the payment's hash. `sent` runs first, so a closed page can carry on. */
export async function payFrom(name: ChainName, price: number, stellar: string, sent: (hash: string) => void): Promise<void> {
  const wallet = (window as { ethereum?: Provider }).ethereum, chain = CHAINS[name], id = `0x${chain.chainId.toString(16)}`, { units } = burnOf(chain, price);
  if (!wallet) throw new Problem("We found no wallet for other chains in this browser. Install one such as MetaMask, or use the practice wallet.");
  const ask = async <T>(method: string, ...params: unknown[]): Promise<T> => {
    try { return (await wallet.request({ method, params })) as T; } catch (e) {
      if (code(e) === 4001) throw new Problem("You said no in your wallet, so nothing was paid.");
      throw e;
    }
  };
  const [from] = await ask<Hex[]>("eth_requestAccounts");
  if (!from) throw new Problem("Your wallet did not connect, so nothing was paid.");
  await ask("wallet_switchEthereumChain", { chainId: id }).catch(async (e: unknown) => {
    if (code(e) !== UNKNOWN_CHAIN) throw e;
    await ask("wallet_addEthereumChain", { chainId: id, chainName: `${chain.name} testnet`, nativeCurrency: chain.coin, rpcUrls: [chain.rpc], blockExplorerUrls: [chain.explorer] });
  });
  if (Number(await ask<string>("eth_chainId")) !== chain.chainId) throw new Problem(`Switch your wallet to the ${chain.name} test network, then try again.`);
  const read = async (data: string) => BigInt((await ask<string>("eth_call", { to: chain.usdc, data }, "latest")) || "0x0");
  if ((await read(`${BALANCE}${word(from)}`)) < units) throw new Problem(`Your wallet needs ${price} test USDC on ${chain.name}. Circle gives it for free at faucet.circle.com.`);
  const send = (c: Call) => ask<string>("eth_sendTransaction", { from, to: c.to, data: c.data });
  const wait = async (hash: string) => {
    for (;;) {
      const done = await ask<{ status: string } | null>("eth_getTransactionReceipt", hash);
      if (done) { if (Number(done.status) !== 1) throw new Problem(`The payment failed on ${chain.name}, so nothing was paid.`); return; }
      await new Promise((r) => setTimeout(r, 1500));
    }
  };
  if ((await read(`${ALLOWANCE}${word(from)}${word(MESSENGER)}`)) < units) await wait(await send(allowCall(chain, units)));
  const hash = await send(burnCall(chain, price, stellar));
  sent(hash);
  await wait(hash);
}
