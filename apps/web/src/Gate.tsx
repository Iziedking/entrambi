import { useEffect, useRef, type ReactNode } from "react";
import { useAnimate, useReducedMotion } from "motion/react";

export interface Loading {
  /** 0: asked for a demo. 1: the demo exists. 2: its test wallet is ready. */
  progress: 0 | 1 | 2;
  words: ReactNode;
}
interface Props extends Loading {
  /** Close over the page that is showing first. */
  cover: boolean;
  onCovered(): void;
  onOpen(): void;
}

const EASE = [0.22, 1, 0.36, 1] as const, AWAY = 101, WAIT = [70, 58];

/** The way into the demo: the two halves come closer as real steps finish, meet, and open. */
export function Gate({ progress, words, cover, onCovered, onOpen }: Props) {
  const [scope, animate] = useAnimate<HTMLDivElement>(), still = useReducedMotion();
  const queue = useRef<Promise<unknown>>(Promise.resolve()), begun = useRef(false), done = useRef(-1);

  const move = async (away: number, duration: number) => {
    if (still) return;
    const o = { duration, ease: EASE };
    // A hidden tab pauses movement, so never wait for it for long.
    await Promise.race([
      Promise.all([animate(".half-farmer", { x: `${-away}%` }, o), animate(".half-trader", { x: `${away}%` }, o)]),
      new Promise((r) => setTimeout(r, duration * 1000 + 300)),
    ]);
  };
  const then = (work: () => unknown) => { queue.current = queue.current.then(work); };

  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    if (!cover) return;
    then(() => move(0, 0.45));
    then(() => { scope.current?.classList.add("filled"); onCovered(); });
  }, []);

  useEffect(() => {
    if (done.current >= progress) return;
    done.current = progress;
    if (progress < 2) return then(() => move(WAIT[progress]!, 0.6));
    then(() => move(0, 0.45));
    then(async () => {
      scope.current?.classList.replace("filled", "open");
      await move(AWAY, 0.65);
      onOpen();
    });
  }, [progress]);

  return (
    <div className={`gate${cover ? "" : " filled"}`} ref={scope}>
      <div className="gate-words"><p className="gate-name">Entrambi</p>{words}</div>
      <div className="half-farmer" aria-hidden="true" />
      <div className="half-trader" aria-hidden="true" />
    </div>
  );
}
