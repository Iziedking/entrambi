// The browser's own voice reads what Entrambi says. No recording is played.
let on = true;
export const soundOn = () => on;
export const canSpeak = "speechSynthesis" in window;
export const setSound = (value: boolean) => { on = value; if (!value) hush(); };
export const hush = () => { if (canSpeak) speechSynthesis.cancel(); };

let awake = false;
/** Phones let a page speak only after it has spoken during a press. Call this inside the press. */
export const wake = () => {
  if (!canSpeak || !on || awake) return;
  awake = true;
  speechSynthesis.speak(new SpeechSynthesisUtterance(" "));
};

/** Resolves when the words are finished, or at once with the sound off. */
export function speak(words: string): Promise<void> {
  if (!canSpeak || !on) return Promise.resolve();
  return new Promise((done) => {
    const u = new SpeechSynthesisUtterance(words);
    u.lang = "en-GB";
    u.onend = u.onerror = () => done();
    speechSynthesis.speak(u);
    // Some browsers have no voice and never say so.
    setTimeout(() => { if (!speechSynthesis.speaking && !speechSynthesis.pending) done(); }, 600);
    setTimeout(done, 2000 + words.length * 90);
  });
}
