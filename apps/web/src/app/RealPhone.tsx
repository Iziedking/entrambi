import { useApp } from "./state.ts";

/** Our own test phone. It works only during a live call from our phone account, so other visitors do not see it. */
const ON = new URLSearchParams(location.search).has("phone");

export function RealPhone() {
  const { phone } = useApp().view;
  if (!ON || !phone) return null;
  return (
    <section className="real" aria-label="Real phone">
      <p role="status"><strong>{phone.onTheLine ? "A real phone is on the line." : "Real phone"}</strong></p>
      {phone.steps.length > 0 && <ol>{phone.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
      <label htmlFor="real-address">Address for this session</label>
      <input id="real-address" readOnly value={phone.address} onFocus={(e) => e.target.select()} />
      <p>Twilio turns speech into text and an AI model on Amazon Bedrock reads it. What it heard is shown only here and is not saved. Use made-up names.</p>
    </section>
  );
}
