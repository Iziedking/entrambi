import { useEffect, type ReactNode } from "react";
import { motion } from "motion/react";
import { ArrowRight, LockOpen, MessageSquareText, X } from "lucide-react";
import { EASE } from "./app/state.ts";
import type { Gated } from "./main.tsx";
import { API_GUIDE, SiteFoot, SiteTop, through } from "./Site.tsx";
import "./app/app.css";
import "./pay/pay.css";
import "./home.css";

/** Each figure was read at its source. */
const PROOF = [
  { who: "People", big: "27%", words: "of 330 Lagos market traders had lost money to a fraudulent digital payment.", source: "Punch, February 2025", link: "https://punchng.com/how-fake-alerts-network-glitches-undermine-digital-trust-in-lagos-markets/" },
  { who: "Businesses", big: "52%", words: "of the same traders had received an alert for a payment that never came.", source: "Punch, February 2025", link: "https://punchng.com/how-fake-alerts-network-glitches-undermine-digital-trust-in-lagos-markets/" },
  { who: "Farmers", big: "₦1.5m", words: "of cows and goats left one Nasarawa seller for a fake alert. The seller found out at the bank.", source: "Daily Trust, October 2022", link: "https://dailytrust.com/how-fraudsters-use-fake-alert-to-buy-n1-5m-cows-goats-from-us/" },
] as const;

/** The whole sale. The mark's two colours show whose part it is. */
const PARTS = [
  { who: "buyer", title: "The buyer pays once", words: "In naira, or in USDC from Stellar or another chain. The full price locks in a public contract on Stellar." },
  { who: "seller", title: "The seller checks, then sends", words: "The page, the API or the phone says \"Money locked\". A screenshot or an SMS cannot change that answer." },
  { who: "buyer", title: "The buyer sees the goods, then releases", words: "One tap pays the seller's bank account or wallet. If nothing arrives, the money goes back to the buyer." },
] as const;

/** Each is a transaction or a rule on Stellar, not a promise of ours. */
const STELLAR = [
  { title: "Holds the money", words: "A smart contract keeps the full price until the sale is finished. It has no owner and no upgrade." },
  { title: "Refuses everyone else", words: "Only the buyer can release it. Our own server has tried to take it, and Stellar refused every time." },
  { title: "Brings in other chains", words: "A buyer pays in USDC on Arc, Base, Arbitrum or Ethereum. Circle's CCTP delivers it to Stellar, where it locks for the seller." },
  { title: "Pays the seller", words: "One release settles in seconds, to a Stellar wallet or to the bank that serves many sellers from one account." },
  { title: "Answers every check", words: "Each answer is read from the contract at that moment. Anyone can read the same thing without us." },
] as const;

/** What our own server tries in the demo shop. Stellar refuses each one. */
const TRIES = ["Release the money itself", "Refund it early", "Name another buyer", "Swap in its own account"];

const ASK = `POST /v1/payments

{
  "amount": 27000,
  "for": "Running shoes, size 42"
}`;
const ANSWER = `GET /v1/payments/{id}

{
  "status": "locked",
  "safe_to_send": true,
  "safe_to_hand_over": false
}`;

const Rise = ({ children, className }: { children: ReactNode; className?: string }) => (
  <motion.div className={className} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -12% 0px" }} transition={{ duration: 0.6, ease: EASE }}>{children}</motion.div>
);

export function Home({ onEnter }: { onEnter(to: Gated): void }) {
  // The page is drawn after the browser has looked for the part named in the address.
  useEffect(() => { if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, []);
  const shop = { href: "/shop", onClick: through("/shop", onEnter) }, phone = { href: "/app", onClick: through("/app", onEnter) };
  return (
    <div className="home">
      <SiteTop at="/" onEnter={onEnter} />
      <main>
        <section className="hero">
          <div className="half-farmer" aria-hidden="true" />
          <motion.div className="pitch" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE }}>
            <h1>Get paid by people you have never met</h1>
            <p>Entrambi secures the payment between a buyer and a seller. The money locks on Stellar, the seller sees that it is there, and only then do the goods move.</p>
            <div className="pitch-do"><a className="button main" {...shop}>See a fake payment fail<ArrowRight aria-hidden="true" /></a><a className="button plain" href="/new">Create a payment link</a></div>
          </motion.div>
          <div className="hero-claims" aria-hidden="true">
            <motion.div className="alert" initial={{ opacity: 0, y: -32 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE, delay: 0.35 }}>
              <p className="alert-head"><MessageSquareText />Credit alert</p><p className="alert-sum">₦27,000 received</p><p className="tag-fake">Fake</p>
            </motion.div>
            <motion.div className="check waiting" initial={{ opacity: 0, y: 32 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE, delay: 0.75 }}>
              <div><LockOpen /><p className="check-title">No money locked</p><p>Do not send the goods.</p></div>
            </motion.div>
          </div>
        </section>

        <section className="risk" id="problem">
          <Rise className="risk-say"><h2>Goods leave on the strength of a message</h2><p>People are scammed by payments that never came. Businesses lose stock to fake alerts. A farmer sells only to buyers nearby, because a stranger far away may never pay. The harvest waits for someone the farmer already knows.</p></Rise>
          <dl>{PROOF.map((p) => <div key={p.big}><dt><small>{p.who}</small>{p.big}</dt><dd>{p.words}</dd><dd><a href={p.link}>{p.source}</a></dd></div>)}</dl>
        </section>

        <section className="ways" id="ways">
          <Rise><h2>One secure payment, three ways in</h2></Rise>
          <div className="ways-grid">
            <article className="way business"><h3>At a checkout</h3><p>A business adds one API call. Its system knows that the money is there before an order leaves the shop.</p><a className="button" {...shop}>Open the demo shop</a></article>
            <article className="way link"><h3>With a payment link</h3><p>Send a link. The buyer pays, and the money goes to your bank account. Neither of you needs to know about crypto or wallets.</p><a className="button" href="/new">Create a payment link</a></article>
            <article className="way phone"><h3>By phone call</h3><p>A farmer with no internet says the deal out loud and links a bank account on the same call. A trader anywhere can then pay for it.</p><a className="button" {...phone}>Try the farmer's phone</a></article>
          </div>
        </section>

        <section className="parts" id="how">
          <Rise><h2>How a sale works</h2></Rise>
          <ol>{PARTS.map((p) => <li key={p.title} className={p.who}><p>{p.who === "buyer" ? "Buyer" : "Seller"}</p><h3>{p.title}</h3><p>{p.words}</p></li>)}</ol>
        </section>

        <section className="settle" id="stellar">
          <Rise className="settle-say"><h2>Stellar does the work</h2><p>People see a price and a bank account. Underneath, every payment settles on Stellar.</p></Rise>
          <ol className="route" aria-label="A payment from another chain"><li><span>Buyer</span>18 USDC on Arc</li><li><span>Circle's CCTP</span>Moves the USDC</li><li><span>Stellar contract</span>Locks it</li><li><span>Seller</span>Paid on release</li></ol>
          <dl>{STELLAR.map((x) => <div key={x.title}><dt>{x.title}</dt><dd>{x.words}</dd></div>)}</dl>
        </section>

        <section className="developers" id="developers">
          <Rise className="developers-say"><h2>One call to know you are paid</h2><p>Create the payment at checkout and send the buyer to its link. Before the goods leave, ask if the money is there. The test network needs no key.</p><a className="button" href={API_GUIDE}>Read the API guide</a></Rise>
          <div className="developers-code"><pre tabIndex={0}><code>{ASK}</code></pre><pre tabIndex={0}><code>{ANSWER}</code></pre></div>
        </section>

        <section className="proofs" id="why">
          <Rise className="proofs-say"><h2>Even we cannot take it</h2><p>The rule is in a contract that nobody can change. Locked money goes to the seller when the buyer releases it, or back to the buyer after the deadline. There is no third way.</p><p>In the demo shop you can run the attack from our own server. Each attempt is a real transaction, and Stellar refuses it.</p></Rise>
          <ul>{TRIES.map((t) => <li key={t}><span>{t}</span><strong><X aria-hidden="true" />Refused</strong></li>)}</ul>
        </section>

        <section className="status" id="status">
          <Rise><h2>What is live, what is test, what comes next</h2></Rise>
          <dl>
            <div><dt>Working now</dt><dd>Payment links, the API and the demo shop</dd><dd>Locks, releases and refunds on Stellar's public test network</dd><dd>Circle's test USDC, paid on Stellar or on Arc's test network</dd><dd>A buyer's key that stays on the buyer's own device</dd></div>
            <div><dt>Simulated for the test</dt><dd>The bank. Payouts to a bank account are shown, and no real bank is involved</dd><dd>Test naira and test USDC have no value</dd><dd>The farmer's phone is drawn on the page. Our real phone line calls only our own number</dd><dd>The buyer must pay through Entrambi. It cannot check an ordinary bank transfer</dd></div>
            <div><dt>Before mainnet</dt><dd>A full security audit of the contract</dd><dd>Licensed payment partners for naira and bank payouts</dd><dd>A public phone line with a local operator</dd><dd>API keys and support for businesses</dd></div>
          </dl>
        </section>

        <section className="begin" id="start">
          <Rise><h2>Don't trust the alert. Check the money.</h2></Rise>
          <div className="begin-two">
            <article><h3>You sell to people you have never met</h3><p>Create a link, share it, and send the goods when your page says "Money locked".</p><a className="button main" href="/new">Create a payment link</a></article>
            <article><h3>You run a shop, an app or a till</h3><p>Let your system ask before an order leaves. The demo shop shows it with test money.</p><a className="button main" {...shop}>Open the demo shop</a></article>
          </div>
        </section>
      </main>
      <SiteFoot onEnter={onEnter} />
    </div>
  );
}
