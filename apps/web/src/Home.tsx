import { useEffect, type ReactNode } from "react";
import { motion } from "motion/react";
import { ArrowRight, LockOpen, MessageSquareText, X } from "lucide-react";
import { EASE } from "./app/state.ts";
import type { Gated } from "./main.tsx";
import { API_GUIDE, SiteFoot, SiteTop, through } from "./Site.tsx";
import "./app/app.css";
import "./pay/pay.css";
import "./home.css";

/** Each was read at its source. */
const PROOF = [
  { big: "52%", words: "of 330 Lagos market traders had received a fake payment alert.", source: "Punch, February 2025", link: "https://punchng.com/how-fake-alerts-network-glitches-undermine-digital-trust-in-lagos-markets/" },
  { big: "27%", words: "of the same traders had lost money to a fraudulent digital payment.", source: "Punch, February 2025", link: "https://punchng.com/how-fake-alerts-network-glitches-undermine-digital-trust-in-lagos-markets/" },
  { big: "₦1.5m", words: "of cows and goats left one Nasarawa seller for a fake alert. The seller found out at the bank.", source: "Daily Trust, October 2022", link: "https://dailytrust.com/how-fraudsters-use-fake-alert-to-buy-n1-5m-cows-goats-from-us/" },
] as const;

/** The whole sale. The mark's two colours show whose part it is. */
const PARTS = [
  { who: "buyer", title: "The buyer locks the money", words: "The full price goes into a public contract on Stellar. The seller cannot take it yet, and neither can we." },
  { who: "seller", title: "The seller checks, then sends", words: "Entrambi reads the contract and says \"Money locked\". A screenshot or an SMS cannot change that answer." },
  { who: "buyer", title: "The buyer sees the goods, then releases", words: "One tap pays the seller, and the goods change hands. If nothing arrives, the money goes back to the buyer." },
] as const;

/** What our own server tries in the demo shop. Stellar refuses each one. */
const TRIES = ["Release the money itself", "Refund it early", "Name another buyer", "Swap in its own account"];

const ASK = `POST /v1/payments

{
  "amount": 45000,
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
            <h1>Don't trust the alert. Check the money.</h1>
            <p>A payment alert can be faked. With Entrambi the buyer's money locks on Stellar, and the seller checks the lock before sending anything.</p>
            <div className="pitch-do"><a className="button main" {...shop}>See a fake payment fail<ArrowRight aria-hidden="true" /></a><a className="button plain" href="/new">Create a payment link</a></div>
          </motion.div>
          <div className="hero-claims" aria-hidden="true">
            <motion.div className="alert" initial={{ opacity: 0, y: -32 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE, delay: 0.35 }}>
              <p className="alert-head"><MessageSquareText />Credit alert</p><p className="alert-sum">₦45,000 received</p><p className="tag-fake">Fake</p>
            </motion.div>
            <motion.div className="check waiting" initial={{ opacity: 0, y: 32 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE, delay: 0.75 }}>
              <div><LockOpen /><p className="check-title">No money locked</p><p>Do not send the goods.</p></div>
            </motion.div>
          </div>
        </section>

        <section className="risk" id="problem">
          <Rise><h2>An alert is only a message</h2></Rise>
          <dl>{PROOF.map((p) => <div key={p.big}><dt>{p.big}</dt><dd>{p.words}</dd><dd><a href={p.link}>{p.source}</a></dd></div>)}</dl>
        </section>

        <section className="parts" id="how">
          <Rise><h2>How a sale works</h2></Rise>
          <ol>{PARTS.map((p) => <li key={p.title} className={p.who}><p>{p.who === "buyer" ? "Buyer" : "Seller"}</p><h3>{p.title}</h3><p>{p.words}</p></li>)}</ol>
        </section>

        <section className="ways" id="ways">
          <Rise><h2>Three ways to use it</h2></Rise>
          <div className="ways-grid">
            <article className="way link"><h3>With a link</h3><p>For any two people. Say what you are selling and the price, then send the link to your buyer.</p><a className="button" href="/new">Create a payment link</a></article>
            <article className="way business"><h3>In your own system</h3><p>A shop, a delivery app or a till asks if the money is there before it lets an order go.</p><a className="button" {...shop}>Open the demo shop</a></article>
            <article className="way phone"><h3>From any phone</h3><p>For a seller with no internet. The example is a farmer selling maize, on a phone drawn on the page.</p><a className="button" {...phone}>Try the farmer's phone</a></article>
          </div>
        </section>

        <section className="developers" id="developers">
          <Rise className="developers-say"><h2>Two requests for developers</h2><p>Ask for the payment at checkout and send the buyer to its link. Before the goods leave, ask if the money is there. The test network needs no key.</p><a className="button" href={API_GUIDE}>Read the API guide</a></Rise>
          <div className="developers-code"><pre tabIndex={0}><code>{ASK}</code></pre><pre tabIndex={0}><code>{ANSWER}</code></pre></div>
        </section>

        <section className="proofs" id="why">
          <Rise className="proofs-say"><h2>Even we cannot take it</h2><p>The rule is in a contract that nobody can change. Locked money goes to the seller when the buyer releases it, or back to the buyer after the deadline. There is no third way.</p><p>In the demo shop you can run the attack from our own server. Each attempt is a real transaction, and Stellar refuses it.</p></Rise>
          <ul>{TRIES.map((t) => <li key={t}><span>{t}</span><strong><X aria-hidden="true" />Refused</strong></li>)}</ul>
        </section>

        <section className="status" id="status">
          <Rise><h2>What is live and what is test</h2></Rise>
          <dl>
            <div><dt>Working now</dt><dd>Payment links, the API and the demo shop</dd><dd>Locks, releases and refunds on Stellar's public test network</dd><dd>A buyer's key that stays on the buyer's own device</dd></div>
            <div><dt>Test only</dt><dd>The money is test naira, and the seller's bank is simulated</dd><dd>The buyer must pay through Entrambi. It cannot check an ordinary bank transfer</dd><dd>The farmer's phone is drawn on the page and is not on a phone network</dd><dd>The contract has not been audited</dd></div>
          </dl>
        </section>

        <section className="begin" id="start">
          <Rise><h2>Check the money before you send</h2></Rise>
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
