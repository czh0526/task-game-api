import assert from "node:assert/strict";
import test from "node:test";
import { ageFromID, birthFromID } from "../src/idAge.ts";

const now = new Date("2026-11-30T15:00:00.000Z"); // 2026-11-30 23:00 in Shanghai

test("18-digit id uses YYYYMMDD at characters 7-14", () => {
  assert.deepEqual(birthFromID("110101199001011234"), { year: 1990, month: 1, day: 1 });
  assert.equal(ageFromID("110101199001011234", now), 36);
  assert.equal(ageFromID("110101199012011234", now), 35);
});

test("15-digit id uses 19YY", () => {
  assert.equal(ageFromID("110101900101123", now), 36);
});

test("empty or impossible birth dates stay blank", () => {
  assert.equal(ageFromID("", now), null);
  assert.equal(ageFromID("110101199002301234", now), null);
  assert.equal(ageFromID("123", now), null);
});
