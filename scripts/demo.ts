// The whole story on Stellar testnet. No key, no phone and no real money.
import { writeFileSync } from "node:fs";
import { Operation } from "@stellar/stellar-sdk";
import { amountOf, CallLine, Desk, NAIRA, refundAfter, Ringer, SimulatedBank, Store, termsHash, type DealRecord, type Input, type Terms } from "@entrambi/core";
import { lockArgs, Network, payoutProblem, StellarChain, tagged, txLink, V } from "@entrambi/core/stellar";
import { accounts, attack, classic, deploy, sample, testNaira } from "@entrambi/testnet";
import testnet from "../deployments/testnet.json" with { type: "json" };

const started = Date.now(), lines: string[] = [];
const print = (line = "") => { lines.push(line); console.log(line); };
const scene = (title: string) => print(`\n${title}\n${"-".repeat(title.length)}`);
const link = (what: string, hash: string) => print(`  ${what}\n    ${txLink(hash)}`);
let checks = 0;
const must = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`Not as expected: ${what}`);
  checks += 1;
  print(`  [ok] ${what}`);
};
const naira = (n: bigint) => (n / NAIRA).toLocaleString("en");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const net = new Network(), example = sample();
const speech = example.say;
const savedAnswer = async (heard: string) => {
  const answer = example.answer(heard);
  if (!answer) throw new Error("no saved answer for these words");
  return answer;
};

print("ENTRAMBI DEMO on Stellar testnet");
print("Test money with no value. Throwaway test keys. The bank is simulated.");
print(`AI answers were saved from ${example.model} on ${example.recordedAt.slice(0, 10)}. Only the delivery date is moved.`);
print("This takes about three minutes.");

scene("1. Fresh test accounts");
const who = await accounts(net, ["payer", "line", "trader", "bank", "stranger", "issuer"] as const);
const pub = { line: who.line.publicKey(), trader: who.trader.publicKey(), bank: who.bank.publicKey(), stranger: who.stranger.publicKey() };
const { asset, token, flagsTx } = await testNaira(net, who.issuer, [who.trader, who.bank, who.stranger], who.payer);
link("The issuer of the test naira gives up the power to freeze it or take it back", flagsTx);
const issued = await classic(net, who.issuer, [Operation.payment({ destination: pub.trader, asset, amount: "1000000" })]);
must(issued.ok, "the trader has 1,000,000 test naira");
const made = await deploy(net, testnet.wasmHash, token, pub.line, who.payer);
const contractId = String(made.value);
link(`Contract ${contractId}`, made.hash);
must(await payoutProblem(net, { payout: pub.bank, token, issuer: who.issuer.publicKey(), source: who.payer.publicKey() }) === null, "the bank's payout account can hold the test naira");

const store = new Store(), bank = new SimulatedBank(store.state.bank, store.save);
const chain = new StellarChain({ net, contractId, payout: pub.bank, payers: [who.payer], line: who.line });
const desk = new Desk({ chain, store, bank });
const phone = new CallLine({ desk, understand: savedAnswer, onError: (e) => console.error("  (our side)", e instanceof Error ? e.message : e) });
const balance = async (a: string) => (await net.read(token, "balance", [V.addr(a)], who.payer.publicKey())).value as bigint;
const holds = async (what: string, trader: number, bankHas: number, contract: number) => {
  const got = (await Promise.all([pub.trader, pub.bank, contractId].map(balance))).map(naira);
  const want = [trader, bankHas, contract].map((x) => x.toLocaleString("en"));
  must(got.join() === want.join(), `${what}: trader ${got[0]}, farmer's bank ${got[1]}, contract ${got[2]}`);
};

let calls = 0;
/** Makes one call and prints both sides of it. */
async function call(name: string, inputs: Input[]): Promise<string> {
  const id = `demo-${++calls}`;
  let r = await phone.handle(id, 0);
  print(`  Entrambi: ${calls === 1 ? r.say : "(the same greeting)"}`);
  for (const input of inputs) {
    print(`  ${name}: ${input.speech ? `"${input.speech}"` : `[types ${input.keys}]`}`);
    r = await phone.handle(id, r.step, input);
    print(`  Entrambi: ${r.say}`);
    while (r.expect === "wait") { await sleep(1000); r = await phone.handle(id, r.step); if (r.expect !== "wait") print(`  Entrambi: ${r.say}`); }
  }
  return r.say;
}
const statusCall = (deal: DealRecord) => call("Farmer", [{ keys: deal.number }, { keys: "1" }]);

scene("2. The farmer calls");
await call("Farmer", [{ speech: speech("farmer") }, { keys: "1" }, { keys: "0000000101" }, { keys: "1" }]);
const deal = store.state.deals[0];
if (!deal) throw new Error("the deal was not recorded");
must((await statusCall(deal)).startsWith("No money yet. Do not load"), "before any money is locked, the farmer hears: do not load");

scene("3. The trader calls and says a different price");
const first = await call("Trader", [{ keys: deal.number }, { keys: "2" }, { speech: speech("trader-first") }, { keys: "1" }]);
must(/You said 45,000 .* The farmer said 50,000/.test(first) && !deal.traderTerms, "the two versions differ, so nothing can be locked");
await holds("nothing moved", 1_000_000, 0, 0);

scene("4. They talk, and the trader calls again");
const second = await call("Trader", [{ keys: deal.number }, { keys: "2" }, { speech: speech("trader-again") }, { keys: "1" }]);
must(second.startsWith("You both said the same deal"), "both versions match");
const guess = await desk.nameTrader(deal, { code: "000000", wallet: pub.stranger, caller: "stranger" }).then(() => "named", () => "refused");
must(guess === "refused", "a stranger who knows only the deal number cannot be named as the trader");
const code = /page code is ((?:\d ){5}\d)/.exec(second)![1]!.replaceAll(" ", "");
await desk.nameTrader(deal, { code, wallet: pub.trader, caller: "trader" });
print("  The trader's page sends the deal number and the code. Our server names the trader's wallet on Stellar.");
/** Built from the trader's own words, as the trader's page does. */
const traderSigns = (d: DealRecord, terms: Terms, buyer = pub.trader, deadline = refundAfter(terms.deliverBy)) => lockArgs({
  id: d.id, buyer, payout: pub.bank, payoutId: d.payoutId, amount: amountOf(terms), refundAfter: deadline,
  termsHash: termsHash({ passphrase: net.passphrase, contractId, terms, salt: Buffer.from(d.salt, "hex") }),
});
const refused = async (what: string, d: DealRecord, fn: string, args: Parameters<typeof attack>[1]["args"], attacker: typeof who.line, why: string) => {
  const r = await attack(net, { contractId, wasmHash: testnet.wasmHash, dealId: d.id, fn, args, attacker });
  must(r.failed && r.why.includes(why), `${what}: refused (${r.why})`);
  print(`    ${txLink(r.hash)}`);
};
await refused("a stranger copies the deal and tries to lock first", deal, "lock", traderSigns(deal, deal.terms, pub.stranger), who.stranger, "contract error 12");
await refused("the trader tries to lock at 45,000", deal, "lock", traderSigns(deal, { ...deal.terms, unitPrice: 45_000 }), who.trader, "contract error 7");
const locked = await net.invoke(contractId, "lock", traderSigns(deal, deal.traderTerms!), who.payer, [who.trader]);
link("The trader locks 500,000 test naira", locked.hash);
await holds("the money is in the contract", 500_000, 0, 500_000);
must((await statusCall(deal)).startsWith("The money is locked. You can load."), "the farmer hears: you can load");

scene("5. Our own server tries to take the money");
await refused("our server tries to release it", deal, "release", [V.u64(deal.id), V.addr(tagged(pub.bank, deal.payoutId))], who.line, "auth error");
await refused("our server tries to refund early", deal, "refund", [V.u64(deal.id)], who.line, "contract error 11");
await refused("our server tries to change the trader", deal, "name_buyer", [V.u64(deal.id), V.addr(pub.line)], who.line, "contract error 4");
const swap = traderSigns(deal, deal.terms, pub.line);
swap[2] = V.addr(pub.line);
await refused("our server tries to lock again with its own payout account", deal, "lock", swap, who.line, "contract error 4");
await holds("after every attempt, nothing moved", 500_000, 0, 500_000);

scene("6. The goods arrive and the trader releases");
const ringer = new Ringer(desk, chain.releases(made.ledger), (d, say) => { print(`  Farmer's phone rings for deal ${d.number}. Entrambi: ${say}`); });
const releaseArgs = [V.u64(deal.id), V.addr(tagged(pub.bank, deal.payoutId))];
const released = await net.invoke(contractId, "release", releaseArgs, who.payer, [who.trader]);
link("The trader releases", released.hash);
for (let i = 0; i < 30 && !deal.rang; i++) { await ringer.poll(); if (!deal.rang) await sleep(2000); }
must(deal.rang === true, "the release on Stellar made the phone ring");
await ringer.poll();
for (const p of (await chain.payments(token, made.ledger)(undefined)).events) {
  if (bank.credit(p.eventId, p.payoutId, p.amount)) print(`  SIMULATED BANK: ${naira(p.amount)} test naira for the farmer, found by payout number ${p.payoutId}`);
}
must(bank.balance("0000000101") === amountOf(deal.terms), "the simulated bank credited the right farmer once");
await refused("the trader tries to release twice", deal, "release", releaseArgs, who.trader, "contract error 4");
await holds("the farmer's bank has the money", 500_000, 500_000, 0);

scene("7. Another deal is never delivered");
print("  This deal is set up by the script with a deadline one minute away, so it is always too close to load.");
const soon = Number((await net.server.getLatestLedger()).closeTime) + 60;
const late = await desk.openDeal({ ...deal.terms, quantity: 2 }, "0000000102", soon);
store.update(late, { traderTerms: late.terms });
await desk.nameTrader(late, { code: desk.issuePageCode(late), wallet: pub.trader, caller: "trader" });
await net.invoke(contractId, "lock", traderSigns(late, late.terms, pub.trader, soon), who.payer, [who.trader]);
await holds("the trader locked 100,000", 400_000, 500_000, 100_000);
must((await statusCall(late)).startsWith("Do not load."), "the farmer hears: do not load");
while (Number((await net.server.getLatestLedger()).closeTime) < soon) await sleep(2000);
const refund = await net.invoke(contractId, "refund", [V.u64(late.id)], who.stranger);
link("After the deadline, anyone can start the refund. A stranger does", refund.hash);
await holds("the money went back to the trader only", 500_000, 500_000, 0);
must((await statusCall(late)) === "Refunded. Do not deliver.", "the farmer hears: do not deliver");

scene("Done");
print(`  ${checks} of ${checks} checks passed in ${Math.round((Date.now() - started) / 1000)} seconds.`);
print(`  Contract:   ${contractId}`);
print(`  Test naira: ${token}`);
print("  \"Refused\" lines are real failed transactions. Open any link to check.");
if (process.argv.includes("--save")) {
  writeFileSync(new URL("./saved-run.json", import.meta.url), `${JSON.stringify({ recordedAt: new Date(started).toISOString(), lines }, null, 1)}\n`);
}
