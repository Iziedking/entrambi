import { useState } from "react";
import { ChevronRight, FileText, Info, Landmark, Plus, RotateCcw, ScanFace, ShieldCheck, Volume2 } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { canSpeak, setSound, soundOn } from "../voice.ts";
import { CODE } from "./Handset.tsx";
import { Record } from "./Deals.tsx";
import { go, naira, UNLOCK, useApp } from "./state.ts";

export function Money() {
  const { view, run } = useApp(), { wallet, linked } = view, locked = view.deal?.phase === "Locked" ? view.deal.total : null;
  return (
    <>
      <p className="sum">{wallet?.money ? naira(wallet.money) : "\u20a6 ..."}</p>
      <p className="lead center">Test money you can use{locked && `. ${naira(locked)} more is locked in a deal`}</p>
      <div className="foot first"><button type="button" className="button main" disabled={view.busy !== null || !view.canFund} onClick={() => (linked ? run("fund") : go("bank"))}><Plus aria-hidden="true" />{linked ? "Add \u20a6500,000" : "Link a bank account"}</button></div>
      <Row icon={Landmark} title={linked ? linked.name : "Bank account"} words={linked ? `Practice Bank, ending ${linked.ending}` : "Not linked"} to={() => go("bank")} />
      <h2 className="second">Recorded on Stellar</h2>
      <Record />
    </>
  );
}

function Row({ icon: Icon, title, words, to, end }: { icon: ComponentType<{ "aria-hidden": "true" }>; title: string; words?: string; to?: () => void; end?: ReactNode }) {
  const inside = <><Icon aria-hidden="true" /><span><strong>{title}</strong>{words && <small>{words}</small>}</span>{end ?? <ChevronRight aria-hidden="true" />}</>;
  return to ? <button type="button" className="row-link" onClick={to}>{inside}</button> : <div className="row-link">{inside}</div>;
}

export function Account() {
  const { view, again } = useApp(), [sound, setOn] = useState(soundOn), name = view.linked?.name, sure = useState(false);
  return (
    <>
      <div className="person"><span aria-hidden="true">{(name ?? "Trader").split(" ").map((w) => w[0]).join("")}</span><div><h2>{name ?? "Trader"}</h2><p>Trader, practice profile</p></div></div>
      <div className="group">
        <Row icon={ScanFace} title="How you approve" words={view.wallet?.kind === "fingerprint" ? UNLOCK : "Test key"} to={() => go("approval")} />
        <Row icon={Landmark} title="Bank account" words={view.linked ? `Practice Bank, ending ${view.linked.ending}` : "Not linked"} to={() => go("bank")} />
      </div>
      <div className="group">
        {canSpeak && <label className="row-link"><Volume2 aria-hidden="true" /><span><strong>Read calls aloud</strong><small>On the farmer's phone</small></span><input type="checkbox" role="switch" checked={sound} onChange={(e) => { setSound(e.target.checked); setOn(e.target.checked); }} /></label>}
        <Row icon={ShieldCheck} title="Test the lock" words={view.deal?.phase === "Locked" ? "Make our server try to take the money" : "Lock a deal first"} to={() => go("protect")} />
      </div>
      <div className="group">
        <Row icon={Info} title="About this preview" words="What is real and what is practice" to={() => go("about")} />
        <a className="row-link" href={`https://stellar.expert/explorer/testnet/contract/${view.contractId}`} target="_blank" rel="noreferrer"><FileText aria-hidden="true" /><span><strong>The contract</strong><small>On Stellar's test network</small></span><ChevronRight aria-hidden="true" /></a>
        <Row icon={RotateCcw} title={sure[0] ? "Tap again to start over" : "Start over"} words="Leaves this session and its deals" to={() => (sure[0] ? again() : sure[1](true))} />
      </div>
    </>
  );
}

export function About() {
  const { view } = useApp(), facts: [string, string][] = [
    ["Stellar", "Real transactions on the public test network. Every step links to its record."],
    ["Money", "Test naira. It has no value."],
    ["Bank", "Practice Bank is simulated. No real account is accepted."],
    ["Dial code", `${CODE} works on the phone shown here. A live code must be assigned by the regulator and the phone networks.`],
    ["Voice calls", view.ai.live ? "Your words are read by an AI model on Amazon Bedrock. Do not say real names or numbers." : "The example sentence uses a saved AI answer. Code checks every number, not the AI."],
    ["Approval", view.wallet?.kind === "fingerprint" ? "This device holds your key. Our server cannot use it." : "Our server holds a test key for you. Turn on your device's own check in Account."],
    ["Goods", "Entrambi cannot judge the goods. Someone you trust must check them."],
    ["Contract", "It has not been audited."],
  ];
  return <dl className="facts tall">{facts.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>;
}
