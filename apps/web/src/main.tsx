import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import "@fontsource-variable/funnel-display/wght.css";
import "@fontsource-variable/funnel-sans/wght.css";
import "@fontsource/vt323/400.css";
import "./style.css";
import { Gate, type Loading } from "./Gate.tsx";
import { Home } from "./Home.tsx";
import { Stage } from "./app/Stage.tsx";
import { New } from "./pay/New.tsx";
import { Pay } from "./pay/Pay.tsx";
import { Shop } from "./pay/Shop.tsx";

/** The two places that start with a real step on Stellar, so they open through the gate. */
export type Gated = "/app" | "/shop";
const PAGES = {
  "/": { title: "Entrambi", colour: "#ffffff" }, "/app": { title: "Entrambi, on any phone", colour: "#143c30" }, "/shop": { title: "Entrambi, demo shop", colour: "#ffffff" },
  "/new": { title: "Entrambi, payment link", colour: "#ffffff" }, "/pay": { title: "Entrambi payment", colour: "#ffffff" },
} as const;
const START: Loading = { progress: 0, words: <p role="status">Opening Entrambi.</p> };
const here = (): keyof typeof PAGES => {
  const first = `/${location.pathname.split("/")[1] ?? ""}`;
  return first === "/demo" ? "/app" : first in PAGES ? first as keyof typeof PAGES : "/";
};
const gated = (page: string): page is Gated => page === "/app" || page === "/shop";

function App() {
  const [page, setPage] = useState(here), [loading, setLoading] = useState(START), [next, setNext] = useState<Gated>("/shop");
  const [gate, setGate] = useState<"cover" | "wait" | null>(gated(page) ? "wait" : null);
  useEffect(() => {
    document.title = PAGES[page].title;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", PAGES[page].colour);
  }, [page]);
  const show = useCallback((to: keyof typeof PAGES) => { setPage(to); scrollTo({ top: 0, behavior: "instant" }); }, []);
  useEffect(() => {
    // Inside the app only the part after "#" changes, and the app handles that itself.
    let now = here();
    const back = () => { const to = here(); if (to === now) return; now = to; setLoading(START); setGate(gated(to) ? "wait" : null); show(to); };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [show, page]);
  const enter = useCallback((to: Gated) => { setNext(to); setLoading(START); setGate("cover"); }, []);
  const covered = useCallback(() => { history.pushState(null, "", next); show(next); }, [show, next]);
  return (
    <MotionConfig reducedMotion="user">
      <div inert={gate !== null}>
        {page === "/app" ? <Stage onLoading={setLoading} /> : page === "/shop" ? <Shop onLoading={setLoading} /> : page === "/new" ? <New /> : page === "/pay" ? <Pay id={location.pathname.split("/")[2] ?? ""} /> : <Home onEnter={enter} />}
      </div>
      {gate && <Gate key={gate} {...loading} cover={gate === "cover"} onCovered={covered} onOpen={() => setGate(null)} />}
    </MotionConfig>
  );
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
