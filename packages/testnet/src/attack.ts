// Sends a call that must be refused, signed only by the attacker, so that the
// refusal is a real failed transaction and not only a simulation.
import { Address, Keypair, Operation, rpc, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { V, type Network } from "@entrambi/core/stellar";

const KIND = ["contract", "wasm", "context", "storage", "object", "crypto", "events", "budget", "value", "auth"];

/** Every error in the network's own record of a transaction. */
function errorsIn(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((x) => errorsIn(x, found));
  else if (value && typeof value === "object") {
    const e = (value as { error?: { type?: number; contractCode?: number } }).error;
    if (e && typeof e === "object" && typeof e.type === "number") found.add(e.type === 0 ? `contract error ${e.contractCode}` : `${KIND[e.type] ?? e.type} error`);
    Object.values(value).forEach((x) => errorsIn(x, found));
  }
  return found;
}

export async function attack(net: Network, o: { contractId: string; wasmHash: string; dealId: string; fn: string; args: xdr.ScVal[]; attacker: Keypair }) {
  const contract = Address.fromString(o.contractId).toScAddress();
  const data = (key: xdr.ScVal) =>
    xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract, key, durability: xdr.ContractDataDurability.persistent }));
  const call = new xdr.InvokeContractArgs({ contractAddress: contract, functionName: o.fn, args: o.args });
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call), subInvocations: [],
    }),
  });
  const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(o.wasmHash, "hex") }));
  const deal = data(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Deal"), V.u64(o.dealId)]));
  const resources = new SorobanDataBuilder()
    .setFootprint([data(xdr.ScVal.scvLedgerKeyContractInstance()), code], [deal])
    .setResources(20_000_000, 5_000, 4_000).setResourceFee(5_000_000).build();
  const { hash, done } = await net.submit(o.attacker.publicKey(), async () => {
    const tx = (await net.builder(o.attacker.publicKey(), "6000000"))
      .addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(call), auth: [auth] }))
      .setSorobanData(resources).build();
    tx.sign(o.attacker);
    return tx;
  });
  const record = "diagnosticEventsXdr" in done ? (done.diagnosticEventsXdr ?? []) : [];
  return { hash, failed: done.status === rpc.Api.GetTransactionStatus.FAILED, why: [...errorsIn(record.map((e) => e.toXdrObject()))].join(", ") };
}
