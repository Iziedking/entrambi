// The buyer's own Stellar wallet: Varial, the browser extension that used to be
// called Freighter. It keeps the key, and shows the buyer what they sign.
import { getNetwork, isConnected, requestAccess, signAuthEntry, signTransaction } from "@stellar/varial-sdk";
import { TESTNET } from "@entrambi/core/stellar";
import { Problem } from "../api.ts";
import type { Signer } from "./device.ts";

/** The wallet's words are for developers, so they are not shown. */
const refused = () => new Problem("Your wallet did not sign, so nothing was approved.");

export async function ownWallet(): Promise<Signer> {
  if (!(await isConnected()).isConnected) throw new Problem("We found no Stellar wallet in this browser. Install the Varial extension, switch it to Testnet, then reload this page.");
  const { address, error } = await requestAccess();
  if (error || !address) throw new Problem("Your wallet did not connect, so nothing was approved.");
  if ((await getNetwork()).networkPassphrase !== TESTNET.passphrase) throw new Problem("Your wallet is on another network. Switch it to Testnet, then try again.");
  const o = { networkPassphrase: TESTNET.passphrase, address };
  return {
    address,
    signTx: async (tx) => {
      const { signedTxXdr, error } = await signTransaction(tx.toXDR(), o);
      if (error || !signedTxXdr) throw refused();
      return signedTxXdr;
    },
    entry: async (preimage) => {
      const { signedAuthEntry, signerAddress, error } = await signAuthEntry(preimage.toXdr("base64"), o);
      if (error || !signedAuthEntry) throw refused();
      return { signature: Uint8Array.from(atob(signedAuthEntry), (c) => c.charCodeAt(0)), publicKey: signerAddress };
    },
  };
}
