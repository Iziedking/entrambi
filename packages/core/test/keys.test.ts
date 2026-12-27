import assert from "node:assert/strict";
import test from "node:test";
import { spokenAgain, spokenDigits, spokenMenu, spokenYesNo } from "../src/keys.ts";

test("yes and no are understood, and anything unclear is not an answer", () => {
  for (const yes of ["Yes.", "yes that's right", "Okay", "One", "1", "correct", "Yeah, sure"]) assert.equal(spokenYesNo(yes), "1", yes);
  for (const no of ["No.", "no change it", "two", "2", "wrong", "Nope"]) assert.equal(spokenYesNo(no), "2", no);
  for (const unclear of ["", "that's not right", "it isn't right", "yes no", "press one or two", "maize", "yesterday", "11"]) assert.equal(spokenYesNo(unclear), undefined, unclear);
});

test("the menu and the second try are understood", () => {
  assert.deepEqual(["check the money", "I am the trader", "one", "two", "check trader", "hello"].map(spokenMenu), ["1", "2", "1", "2", undefined, undefined]);
  assert.deepEqual(["again", "yes", "no", "not again"].map(spokenAgain), ["1", "1", "2", undefined]);
});

test("spoken numbers need the exact count and nothing else", () => {
  for (const s of ["417302", "4 1 7 3 0 2.", "four one seven three zero two", "the number is 41 7302", "four one seven three oh two"]) assert.equal(spokenDigits(s, 6), "417302", s);
  assert.equal(spokenDigits("double seven, triple zero, one", 6), "770001");
  assert.equal(spokenDigits("one zero one", 3), "101");
  for (const s of ["", "41730", "4173021", "four one seven three bags two", "ten bags of maize", "one hundred and one"]) assert.equal(spokenDigits(s, 6), undefined, s);
});
