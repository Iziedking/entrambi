import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from "motion/react";
import { ArrowRight, X } from "lucide-react";
import { CODE } from "./app/Handset.tsx";
import { EASE } from "./app/state.ts";
import { HALF, Name } from "./Mark.tsx";
import "./app/app.css";
import "./home.css";

/** A day in Lagos, so the example never shows an old date. */
const day = (ahead: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "long", day: "numeric", month: "long" })
  .format(Date.now() + ahead * 86400_000).replace(",", "");

/** Why neither one goes first. */
const FEARS = [
  { who: "farmer", name: "Farmer", asks: "If I load first, will the money come?", words: "Bags and a truck are already paid for. All the farmer has is a promise." },
  { who: "trader", name: "Trader", asks: "If I pay first, what will arrive?", words: "All the trader has is the farmer's word. A photo can be old, or show another field." },
] as const;

/** Each was read at its source. */
const PROOF = [
  { big: "67%", words: "of 904 contract farmers asked in Tanzania agreed that buyers paid late.", source: "Bank of Tanzania, 2014 survey", link: "https://www.bot.go.tz/Publications/Other/Working%20Papers%20Series/en/2020021122482959244.pdf" },
  { big: "Under 1%", words: "of over 2,000 answers from traders in Benin and Malawi relied on the seller to judge quality. The traders looked for themselves.", source: "Oxford and IFPRI, 1999 to 2000 survey", link: "https://doi.org/10.1596/1813-9450-2734" },
  { big: "86%", words: "of Nigerian smallholders who sell crops use their local market. Only 14% use a regional one.", source: "CGAP national survey, 2017", link: "https://documents1.worldbank.org/curated/en/316661513583254475/pdf/122092-WP-PUBLIC-Working-Paper-Survey-Segmentation-of-Smallholders-Nigeria-Oct-2017.pdf" },
  { big: "57.5%", words: "of 120 fruit and vegetable growers in Gboko, Benue, blamed lost produce on having no buyers.", source: "University of Agriculture, Makurdi, 2015", link: "https://issr-journals.org/xplore/ijisr/0019/001/IJISR-15-111-07.pdf" },
] as const;

/** The whole sale. The colour shows whose part it is, and `by` says what does the work. */
const SALE = [
  { who: "farmer", title: "The farmer says the deal", by: "AI listens.", words: `From the field, on any phone, in one sentence. AI turns it into five terms and Entrambi reads them back. Or dial ${CODE} for menus with no AI.` },
  { who: "trader", title: "The trader says it too", by: "Code compares.", words: "The trader fills in the same deal without seeing the farmer's. If one part is different, nothing can lock." },
  { who: "trader", title: "The money locks", by: "Stellar holds.", words: "The full price in naira moves into a public contract. The trader approves it on their own phone. The truck is still empty." },
  { who: "farmer", title: "The farmer checks, then loads", by: "Stellar answers.", words: "The farmer asks again from any phone. The reply comes from the locked deal, so the farmer does not have to trust the trader's word." },
  { who: "farmer", title: "The trader looks, then pays", by: "Stellar pays.", words: "The trader, or someone they trust, opens the bags first. Then one approval releases the money, and the farmer's phone rings. If nobody delivers, the money goes back." },
] as const;

const TERMS = [["Produce", "maize"], ["How many", "10"], ["Sold by the", "bag"], ["Price for one", "50,000 naira"]] as const;
/** What our own server tries in the app. Stellar refuses each one. */
const TRIES = ["Release the money itself", "Refund it early", "Name another trader", "Swap in its own account"];

const Rise = ({ children, className }: { children: ReactNode; className?: string }) => (
  <motion.div className={className} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -12% 0px" }} transition={{ duration: 0.6, ease: EASE }}>{children}</motion.div>
);

export function Home({ onEnter }: { onEnter(): void }) {
  const enter = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onEnter();
  };
  return (
    <div className="home">
      <header className="top">
        <a className="name" href="/"><Name /></a>
        <a className="button" href="/app" onClick={enter}>Open the app</a>
      </header>
      <main>
        <section className="hero">
          <div className="half-farmer" aria-hidden="true" />
          <motion.div className="pitch" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE }}>
            <h1>Sell to a buyer you have never met.</h1>
            <p>The farmer knows the money is there before loading. The trader sees the goods before the farmer is paid. Stellar holds the money in between, where even Entrambi cannot touch it.</p>
            <a className="button main" href="/app" onClick={enter}>Try a sale<ArrowRight aria-hidden="true" /></a>
          </motion.div>
          <div className="hero-phone" aria-hidden="true">
            <motion.div initial={{ opacity: 0, y: 48 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: EASE, delay: 0.1 }}><Shot at={1} /></motion.div>
          </div>
        </section>

        <section className="risk" id="problem">
          <Rise><h2>A buyer in another town is a stranger.</h2></Rise>
          <div className="fears">{FEARS.map((f) => <Rise key={f.who} className={`fear ${f.who}`}><p>{f.name}</p><h3>{f.asks}</h3><p>{f.words}</p></Rise>)}</div>
          <Rise><p className="so">So each one stays with the people and the market they already know.</p></Rise>
          <dl>{PROOF.map((p) => <div key={p.big}><dt>{p.big}</dt><dd>{p.words}</dd><dd><a href={p.link}>{p.source}</a></dd></div>)}</dl>
          <p className="fine">These surveys cover different places, crops and years. In Nigeria, many farmers also said the local market pays best. We found no survey of phone deals between farmers and traders who have never met.</p>
        </section>

        <Sale />

        <section className="why" id="why">
          <Rise><h2>AI can mishear. A server can cheat.</h2><p>So Entrambi does not rely on either one. Both people give the deal, and the money sits where our server has no power over it.</p></Rise>
          <div className="two-jobs">
            <article className="job-ai">
              <h3>AI listens</h3>
              <blockquote>"I have ten bags of maize, fifty thousand naira for one bag. I will deliver on {day(5)}."</blockquote>
              <dl>{[...TERMS, ["Deliver by", day(5)] as const].map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
              <p>It lets a farmer make a deal by speaking. Code checks every term against the words that were said, and asks when something is unclear. The AI never decides a match, a status or a payment.</p>
              <p className="fine">In our test of 48 written deals, the AI alone accepted 23 wrong terms. With our checks, 2 got through, and none in the last 12 deals. Real speech will be harder.</p>
            </article>
            <article className="job-stellar">
              <h3>Stellar holds</h3>
              <p>The rule lives in a public contract that nobody can change. The money can only go to this farmer's bank number, or back to this trader after the deadline. Both people deal in naira, and neither has to learn how Stellar works.</p>
              <ul>{TRIES.map((t) => <li key={t}><span>{t}</span><strong><X aria-hidden="true" />Refused</strong></li>)}</ul>
              <p>In the app, tell our server to try these. Each attempt is a real transaction, and Stellar refuses it.</p>
              <p className="fine">The farmer needs no wallet. The payment carries the farmer's number to a bank partner, which is simulated here.</p>
            </article>
          </div>
        </section>

        <section className="status" id="status">
          <Rise><h2>Where it stands</h2></Rise>
          <dl>
            <div><dt>Working now</dt><dd>Deals, locks, releases and refunds on Stellar's public test network</dd><dd>The trader's app, and approval on your own device</dd><dd>The call and the dial menus, on the phone shown in the app</dd></div>
            <div><dt>Still practice</dt><dd>The money is test naira and the bank is simulated</dd><dd>The dial code and the phone line are not connected to a phone network</dd><dd>In the app, the example sentence uses a saved AI answer</dd><dd>There are no listings or photos. The two people find each other first, by phone or on a market site</dd><dd>The contract has not been audited</dd></div>
          </dl>
        </section>

        <Close enter={enter} />
      </main>
      <footer><span className="name"><Name /></span><p>"Entrambi" is Italian for "both".</p><a href="https://github.com/Iziedking/entrambi">Code on GitHub</a></footer>
    </div>
  );
}

/** One sale from start to finish. The phone stays while the parts scroll past it, and the ground takes the colour of whoever acts. */
function Sale() {
  const ref = useRef<HTMLElement>(null), { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] }), [at, setAt] = useState(0), last = SALE.length - 1;
  useMotionValueEvent(scrollYProgress, "change", (p) => setAt(Math.min(last, Math.floor(p * SALE.length))));
  return (
    <section className={`sale ${SALE[at]!.who}`} id="how" ref={ref}>
      <div className="pin">
        <div className="sale-words">
          <h2><span>Farmer sees the money.</span> <span>Trader sees the goods.</span></h2>
          <ol>{SALE.map(({ title, by, words }, i) => <li key={title} className={i === at ? "on" : i < at ? "past" : ""}><h3>{title}</h3><div><p><strong>{by}</strong> {words}</p></div></li>)}</ol>
        </div>
        <div className="sale-phone" aria-hidden="true">
          <AnimatePresence mode="wait" initial={false}><motion.div key={at} initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -40 }} transition={{ duration: 0.35, ease: EASE }}>
            {at === 1 ? <Shot at={0} /> : at === 2 ? <Shot at={1} /> : <Basic at={at} />}
          </motion.div></AnimatePresence>
        </div>
      </div>
    </section>
  );
}

/** The farmer's phone, with words that the app really shows or says. */
function Basic({ at }: { at: number }) {
  const [top, mine, screen] = at === 0 ? ["On the line", "I have ten bags of maize, fifty thousand naira for one bag", "10 bags of maize. Total 500,000 naira."]
    : at === 3 ? ["On the line", "4 8 2 9 1 3", "The money is locked. You can load."] : ["Entrambi", "", "Paid. You can unload."];
  return (
    <div className="handset still">
      <div className="lcd"><p className="lcd-top"><span>{top}</span></p>{mine && <p className="lcd-mine">{mine}</p>}<p>{screen}</p></div>
      <div className="keys">{"123456789*0#".split("").map((k) => <span key={k}>{k}</span>)}</div>
    </div>
  );
}

/** The app's own screens, drawn with the app's own styles. */
function Shot({ at }: { at: 0 | 1 }) {
  return (
    <div className="app shot" inert>
      <div className="app-bar"><span /><p className="shot-title">{at === 0 ? "Your side of the deal" : "Deal"}</p><span className="tag">Testnet</span></div>
      <div className="screen">
        {at === 0 ? <>
          <p className="shot-head">What did you agree?</p>
          <p className="sentence">I am buying <b>10</b> <b>bags</b> of <b>maize</b> at <span className="with">{"\u20a6"}<b>50,000</b></span> for one bag, delivered by <b>{day(5).split(" ")[0]}</b>.</p>
          <p className="total"><span>Total</span><strong>{"\u20a6"}500,000</strong></p>
          <div className="foot"><span className="button main">Compare with the farmer</span></div>
        </> : <>
          <p className="sum">{"\u20a6"}500,000</p>
          <p className="lead center">10 bags of maize</p>
          <ol className="steps" style={{ "--at": 1 } as Record<string, number>}>{["Agreed", "Locked", "Paid"].map((s, i) => <li key={s} className={i < 2 ? "done" : ""}><span>{i + 1}</span>{s}</li>)}</ol>
          <dl className="facts">
            <div><dt>Paid to</dt><dd>Farmer's practice bank</dd></div>
            <div><dt>Deliver by</dt><dd>{day(5)}</dd></div>
            <div><dt>Refund after</dt><dd>{day(7)}</dd></div>
          </dl>
          <div className="foot"><span className="button main">Goods are fine, pay the farmer</span></div>
        </>}
      </div>
    </div>
  );
}

/** The halves come together as the page ends, as they do on the way in. */
function Close({ enter }: { enter(e: MouseEvent): void }) {
  const ref = useRef<HTMLElement>(null), still = useReducedMotion(), { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end end"] });
  const left = useTransform(scrollYProgress, [0, 1], ["-100%", "-62%"]), right = useTransform(scrollYProgress, [0, 1], ["100%", "62%"]);
  return (
    <section className="close" ref={ref}>
      <motion.div className="half-farmer" aria-hidden="true" style={{ x: still ? "-62%" : left }} />
      <motion.div className="half-trader" aria-hidden="true" style={{ x: still ? "62%" : right }} />
      <div>
        <svg viewBox="0 0 40 40" aria-hidden="true"><path className="mark-farmer" d={HALF.farmer} /><path className="mark-trader" d={HALF.trader} /></svg>
        <h2>Same deal. Both sides.</h2>
        <a className="button main" href="/app" onClick={enter}>Play a whole sale</a>
      </div>
    </section>
  );
}
