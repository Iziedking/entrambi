// Fresh throwaway accounts, a test naira and a contract, all on testnet.
import { Address, Asset, AuthImmutableFlag, Keypair, Operation, rpc, type xdr } from "@stellar/stellar-sdk";
import { V, type Done, type Network } from "@entrambi/core/stellar";

type ClassicOp = xdr.Operation;

/** Ordinary Stellar operations, paid by `who` and signed by everyone they touch. */
export async function classic(net: Network, who: Keypair, ops: ClassicOp[], others: Keypair[] = []) {
  const { hash, done } = await net.submit(who.publicKey(), async () => {
    const b = await net.builder(who.publicKey(), "100000");
    for (const op of ops) b.addOperation(op);
    const tx = b.build();
    tx.sign(who, ...others);
    return tx;
  });
  return { hash, ok: done.status === rpc.Api.GetTransactionStatus.SUCCESS };
}

export async function accounts<N extends string>(net: Network, names: readonly N[]): Promise<Record<N, Keypair>> {
  const made = await Promise.all(names.map(async (n) => {
    for (let tries = 1; ; tries++) {
      const key = Keypair.random(); // the faucet refuses an account it already filled
      try {
        await net.server.fundAddress(key.publicKey());
        return [n, key] as const;
      } catch (e) { if (tries >= 4) throw e; }
    }
  }));
  return Object.fromEntries(made) as Record<N, Keypair>;
}

/**
 * A test naira whose issuer has given up the power to freeze or take back
 * money. The flag is set first, before any test naira exists.
 */
export async function testNaira(net: Network, issuer: Keypair, holders: Keypair[], payer: Keypair) {
  const locked = await classic(net, issuer, [Operation.setOptions({ setFlags: AuthImmutableFlag })]);
  if (!locked.ok) throw new Error("could not lock the issuer's flags");
  const asset = new Asset("tNGN", issuer.publicKey());
  await Promise.all(holders.map((k) => classic(net, k, [Operation.changeTrust({ asset })])));
  const made = await net.run(Operation.createStellarAssetContract({ asset }), payer);
  return { asset, token: String(made.value), flagsTx: locked.hash };
}

/** A new copy of the contract that is already on testnet, so no build tools are needed. */
export function deploy(net: Network, wasmHash: string, token: string, line: string, payer: Keypair): Promise<Done> {
  return net.run(Operation.createCustomContract({
    address: Address.fromString(payer.publicKey()),
    wasmHash: Buffer.from(wasmHash, "hex"),
    constructorArgs: [V.addr(token), V.addr(line)],
  }), payer);
}

/** New test naira for any wallet, from the issuer. */
export const giveTestNaira = (net: Network, o: { payer: Keypair; issuer: Keypair; token: string; to: string; amount: bigint }): Promise<Done> =>
  net.invoke(o.token, "transfer", [V.addr(o.issuer.publicKey()), V.addr(o.to), V.i128(o.amount)], o.payer, [o.issuer]);

/**
 * A new wallet with test naira and no XLM at all. The payer covers the small
 * reserve that Stellar asks for each account.
 */
export async function traderWallet(net: Network, o: { payer: Keypair; issuer: Keypair; asset: Asset; amount: string }): Promise<Keypair> {
  const trader = Keypair.random(), address = trader.publicKey();
  const made = await classic(net, o.payer, [
    Operation.beginSponsoringFutureReserves({ sponsoredId: address }),
    Operation.createAccount({ destination: address, startingBalance: "0" }),
    Operation.changeTrust({ asset: o.asset, source: address }),
    Operation.endSponsoringFutureReserves({ source: address }),
    Operation.payment({ destination: address, asset: o.asset, amount: o.amount, source: o.issuer.publicKey() }),
  ], [trader, o.issuer]);
  if (!made.ok) throw new Error("could not make the test wallet");
  return trader;
}
