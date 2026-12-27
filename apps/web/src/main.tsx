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

const START: Loading = { progress: 0, words: <p role="status">Opening Entrambi.</p> };
const here = () => (/^\/(app|demo)$/.test(location.pathname) ? "app" : "home");

function App() {
  const [page, setPage] = useState(here), [loading, setLoading] = useState(START);
  const [gate, setGate] = useState<"cover" | "wait" | null>(page === "app" ? "wait" : null);
  useEffect(() => {
    document.title = page === "app" ? "Entrambi app" : "Entrambi";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", page === "app" ? "#143c30" : "#f5b81f");
  }, [page]);
  const show = useCallback((next: "home" | "app") => { setPage(next); scrollTo({ top: 0, behavior: "instant" }); }, []);
  useEffect(() => {
    // Inside the app only the part after "#" changes, and the app handles that itself.
    let now = here();
    const back = () => { const next = here(); if (next === now && next === "app") return; now = next; setLoading(START); setGate(next === "app" ? "wait" : null); show(next); };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [show, page]);
  const enter = useCallback(() => { setLoading(START); setGate("cover"); }, []);
  const covered = useCallback(() => { history.pushState(null, "", "/app"); show("app"); }, [show]);
  return (
    <MotionConfig reducedMotion="user">
      <div inert={gate !== null}>{page === "app" ? <Stage onLoading={setLoading} /> : <Home onEnter={enter} />}</div>
      {gate && <Gate key={gate} {...loading} cover={gate === "cover"} onCovered={covered} onOpen={() => setGate(null)} />}
    </MotionConfig>
  );
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
