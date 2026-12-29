// A stand-in for Stellar, for tests only.
import { SimulatedBank } from "../src/bank.ts";
import { Desk, type Chain } from "../src/desk.ts";
import type { OnChain } from "../src/status.ts";
import { Store } from "../src/store.ts";

export const NOW = Date.parse("2026-12-24T09:00:00Z");

export class FakeChain implements Chain {
  passphrase = "Test SDF Network ; September 2015";
  contractId = "CDVUWEBKIULQLNODOPOGWN3FWII6BXBA6M2I4LKEEZS4SSRB3BFSGIDO";
  deals: OnChain[] = [];
  ledger = 100;
  /** What a lagging server would answer from. */
  answersFrom: number | null = null;
  now = NOW / 1000;
  opened = 0;
  slow: Promise<void> | null = null;
  down = false;
  async open(d: { payoutId: bigint; amount: bigint; termsHash: Uint8Array; refundAfter: number; payout?: string }) {
    this.opened += 1;
    await this.slow;
    if (this.down) throw new Error("down");
    this.deals.push({ state: 0, refund_after: BigInt(d.refundAfter), amount: d.amount, buyer: null, payout: d.payout ?? "G", payout_id: d.payoutId, terms_hash: d.termsHash });
    return { id: String(this.deals.length), ledger: ++this.ledger };
  }
  async nameBuyer(id: string, wallet: string) {
    if (this.down) throw new Error("down");
    this.deals[Number(id) - 1]!.buyer = wallet;
    return { ledger: ++this.ledger };
  }
  async readDeal(id: string) {
    await this.slow;
    if (this.down) throw new Error("down");
    return { deal: this.deals[Number(id) - 1]!, ledger: this.answersFrom ?? this.ledger, now: this.now };
  }
}

export function setUp(path?: string) {
  const chain = new FakeChain(), store = new Store(path), bank = new SimulatedBank(store.state.bank, store.save);
  const desk = new Desk({ chain, store, bank, statusMs: 50 });
  return { chain, store, bank, desk, status: (n: number) => desk.status(store.state.deals[n]!, NOW / 1000) };
}
