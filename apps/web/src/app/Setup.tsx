import { useEffect, useState } from "react";
import { Check, Landmark, ScanFace } from "lucide-react";
import { bank, Problem } from "../api.ts";
import { go, kept, UNLOCK, useApp } from "./state.ts";

export const keys = () => import("../fingerprint.ts");

/** Whether this device can check who is holding it. Null while we ask. */
export function useDevice() {
  const [able, set] = useState<boolean | null>(null);
  useEffect(() => {
    if (!("PublicKeyCredential" in window)) return set(false);
    void PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(set, () => set(false));
    void keys(); // ready before the press, so that the prompt opens at once
  }, []);
  return able;
}

export function Approval() {
  const { view, visit } = useApp(), able = useDevice(), [working, setWorking] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const first = kept.get(visit, "approve") === null, mine = view.wallet?.kind === "fingerprint", [, redraw] = useState(0);
  const chosen = (what: string) => { kept.set(visit, "approve", what); if (first) redraw((n) => n + 1); else go("account"); };
  const turnOn = async () => {
    setWorking(true);
    setProblem(null);
    try {
      await (await keys()).makeWallet(visit);
      chosen("device");
    } catch (e) {
      const no = (await keys()).wasCancelled(e);
      if (!(e instanceof Problem) && !no) console.error(e);
      setProblem(e instanceof Problem ? e.message : no ? "Cancelled. Nothing was saved." : "This device could not do it. You can use a test key instead.");
    } finally { setWorking(false); }
  };
  return (
    <>
      <div className="art"><ScanFace aria-hidden="true" /></div>
      <h2>{mine ? `${UNLOCK} is on` : "Your money moves only when you say so"}</h2>
      <p className="lead">{mine ? "Every lock and every release needs you, on this device. Our server cannot approve for you." : `Approve each payment with ${UNLOCK}. The key stays on this device. We never see it.`}</p>
      <div className="foot">
        {problem && <p className="problem" role="alert">{problem}</p>}
        {mine ? <button type="button" className="button main" onClick={() => chosen("device")}>Done</button> : <>
          {able !== false && <button type="button" className="button main" disabled={working || able === null || !view.ready} onClick={() => void turnOn()}>{working ? "Making your wallet" : `Turn on ${UNLOCK}`}</button>}
          {able === false && <p className="hint">This browser has no screen lock we can use. On a phone, open this page in Safari or Chrome with a screen lock turned on.</p>}
          <button type="button" className={`button${able === false ? " main" : " plain"}`} disabled={working} onClick={() => chosen("test key")}>Use a test key instead</button>
          <p className="hint">Our server holds the test key, so use it only to look around.</p>
        </>}
      </div>
    </>
  );
}

const START = "0000000102";
export function LinkBank() {
  const { view, visit, setView } = useApp(), first = !view.linked && kept.get(visit, "bank") === null;
  const [account, setAccount] = useState(START), [name, setName] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null), [working, setWorking] = useState(false);
  // Shows the owner's name before linking, as banks do.
  useEffect(() => {
    setName(null);
    setProblem(null);
    if (account.length !== 10) return;
    let old = false;
    bank(visit, account, false).then((r) => { if (!old) setName(r.name); }, (e) => { if (!old) setProblem(e instanceof Problem ? e.message : "Please try again."); });
    return () => { old = true; };
  }, [account, visit]);
  const link = () => {
    setWorking(true);
    bank(visit, account, true).then((r) => { kept.set(visit, "bank", "linked"); setView(r.view); if (!first) go("money"); }, (e) => setProblem(e instanceof Problem ? e.message : "Please try again.")).finally(() => setWorking(false));
  };
  return (
    <>
      <div className="art"><Landmark aria-hidden="true" /></div>
      <h2>Link your bank account</h2>
      <p className="lead">Add money from it, then pay for each deal from the app.</p>
      <div className="field">
        <label htmlFor="account">Account number</label>
        <input id="account" inputMode="numeric" autoComplete="off" maxLength={10} value={account} onChange={(e) => setAccount(e.target.value.replace(/\D/g, ""))} />
        <p className={`owner${name ? " found" : ""}`} role="status">{name ? <><Check aria-hidden="true" />{name}<span>Practice Bank</span></> : problem ?? (account.length === 10 ? "Checking the name" : `${10 - account.length} more numbers`)}</p>
      </div>
      <div className="foot">
        <button type="button" className="button main" disabled={!name || working} onClick={link}>Link this account</button>
        {first && <button type="button" className="button plain" onClick={() => { kept.set(visit, "bank", "later"); setView({ ...view }); }}>Not now</button>}
        <p className="hint">Practice Bank is simulated. Any account that starts with seven zeros works. Never type a real one.</p>
      </div>
    </>
  );
}
