import { useState, type MouseEvent } from "react";
import { Menu, X } from "lucide-react";
import testnet from "../../../deployments/testnet.json" with { type: "json" };
import type { Gated } from "./main.tsx";
import { Name } from "./Mark.tsx";
import "./site.css";

type Enter = (to: Gated) => void;
const LINKS = [["/shop", "Demo shop"], ["/new", "Payment links"], ["/app", "By phone"], ["/#developers", "For developers"]] as const;
const CODE = "https://github.com/Iziedking/entrambi";
export const API_GUIDE = `${CODE}#plug-it-into-your-system`;

/** Opens a page through the loading screen, unless the visitor asked for a new tab. */
export const through = (to: string, onEnter?: Enter) => (e: MouseEvent) => {
  if (!onEnter || (to !== "/shop" && to !== "/app") || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  onEnter(to);
};

/** The same menu on every page. */
export function SiteTop({ at, onEnter }: { at: string; onEnter?: Enter }) {
  const [open, setOpen] = useState(false);
  return (
    <header className={`site-top${open ? " open" : ""}`}>
      <a className="name" href="/"><Name /></a>
      <nav id="site-menu" aria-label="Main">
        {LINKS.map(([to, name]) => <a key={to} href={to} aria-current={to === at ? "page" : undefined} onClick={(e) => { setOpen(false); through(to, onEnter)(e); }}>{name}</a>)}
      </nav>
      <a className="test-mode" href="/#status">Test mode</a>
      <button type="button" className="site-menu" aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen(!open)}>{open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}<span className="unseen">Menu</span></button>
    </header>
  );
}

export function SiteFoot({ onEnter }: { onEnter?: Enter }) {
  return (
    <footer className="site-foot">
      <div className="foot-say"><p className="name"><Name /></p><p>Payments a seller can check before sending anything.</p></div>
      <nav aria-label="Product"><h2>Product</h2>{LINKS.slice(0, 3).map(([to, name]) => <a key={to} href={to} onClick={through(to, onEnter)}>{name}</a>)}</nav>
      <nav aria-label="Developers"><h2>Developers</h2><a href={API_GUIDE}>API guide</a><a href={CODE}>Code on GitHub</a><a href={`https://stellar.expert/explorer/testnet/contract/${testnet.contractId}`}>Contract on Stellar</a></nav>
      <p className="foot-test">Entrambi runs on Stellar's public test network. All money here is test money. <a href="/#status">What is live and what is test</a></p>
    </footer>
  );
}
