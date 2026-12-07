import assert from "node:assert/strict";
import test from "node:test";
import { birthdayForPrompt, formatBirthday, isBirthYearUnknown, UNKNOWN_BIRTH_YEAR } from "./birthday";

test("the unknown-year marker is a leap year so 29 February survives", () => {
  assert.equal(new Date(Date.UTC(UNKNOWN_BIRTH_YEAR, 1, 29)).getUTCDate(), 29);
});

test("detects birthdays whose year is unknown", () => {
  assert.equal(isBirthYearUnknown("1604-04-12"), true);
  assert.equal(isBirthYearUnknown("1991-04-12"), false);
  assert.equal(isBirthYearUnknown(null), false);
  assert.equal(isBirthYearUnknown("garbage"), false);
});

test("formats birthdays with the year only when it is known", () => {
  assert.equal(formatBirthday("1991-04-12", "en-US"), "April 12, 1991");
  assert.equal(formatBirthday("1604-04-12", "en-US"), "April 12");
  assert.equal(formatBirthday("1604-02-29", "en-US"), "February 29");
  assert.equal(formatBirthday("", "en-US"), null);
  assert.equal(formatBirthday(null, "en-US"), null);
});

test("PerchPal never sees the marker year", () => {
  assert.equal(birthdayForPrompt("1604-04-12"), "--04-12");
  assert.equal(birthdayForPrompt("1991-04-12"), "1991-04-12");
  assert.equal(birthdayForPrompt(null), null);
});
