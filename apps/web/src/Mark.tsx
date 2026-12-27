/** One block cut in two. The farmer's half is an E. The trader's half fills its gaps. */
export const HALF = {
  farmer: "M7 0h19v8H14v8h12v8H14v8h12v8H7a7 7 0 0 1-7-7V7a7 7 0 0 1 7-7z",
  trader: "M33 0h-7v8H14v8h12v8H14v8h12v8h7a7 7 0 0 0 7-7V7a7 7 0 0 0-7-7z",
};

export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 40 40" aria-hidden="true">
      <path className="mark-farmer" d={HALF.farmer} />
      <path className="mark-trader" d={HALF.trader} />
    </svg>
  );
}

export const Name = () => <><Mark /><span>Entrambi</span></>;

/** The edge where the two halves meet, for a card. */
export const Teeth = () => <svg className="teeth" viewBox="0 0 16 40" preserveAspectRatio="xMaxYMid meet" aria-hidden="true"><path d="M16 0H8v8H0v8h8v8H0v8h8v8h8z" /></svg>;
