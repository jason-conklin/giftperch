import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays,
  dateInYear,
  daysBetween,
  nextOccurrence,
  occasionLabel,
  occasionSources,
  occurrenceInYear,
  parseDateOnly,
} from "./occurrences";

const recipient = (id: string, birthday: string | null, name = id) => ({ id, name, birthday });
const event = (id: string, overrides: Partial<{ recipient_id: string | null; label: string | null; event_type: string | null; event_date: string | null; occurs_every_year: boolean | null }> = {}) => ({
  id,
  recipient_id: "r1",
  label: "Anniversary",
  event_type: "anniversary",
  event_date: "2020-06-10",
  occurs_every_year: true,
  ...overrides,
});

test("dates are strict calendar dates", () => {
  assert.deepEqual(parseDateOnly("2028-02-29"), { year: 2028, month: 2, day: 29 });
  assert.equal(parseDateOnly("2027-02-29"), null);
  assert.equal(parseDateOnly("2026-13-01"), null);
  assert.equal(parseDateOnly("2026-04-31"), null);
  assert.equal(parseDateOnly("not a date"), null);
  assert.equal(parseDateOnly(null), null);
  assert.deepEqual(parseDateOnly("2026-12-07T00:00:00Z"), { year: 2026, month: 12, day: 7 });
});

test("29 February recurs on 28 February in other years, and on the 29th in leap years", () => {
  assert.deepEqual(dateInYear(2, 29, 2027), { year: 2027, month: 2, day: 28 });
  assert.deepEqual(dateInYear(2, 29, 2028), { year: 2028, month: 2, day: 29 });
  assert.deepEqual(dateInYear(2, 29, 2100), { year: 2100, month: 2, day: 28 });
  const leapling = occasionSources([recipient("r1", "2000-02-29")], [])[0];
  assert.equal(nextOccurrence(leapling, "2027-01-01"), "2027-02-28");
  assert.equal(nextOccurrence(leapling, "2027-03-01"), "2028-02-29");
  assert.equal(occurrenceInYear(leapling, 2027), "2027-02-28");
});

test("annual occasions roll over the year boundary; one-time occasions don't recur", () => {
  const [birthday, once] = occasionSources(
    [recipient("r1", "1990-01-02")],
    [event("e1", { event_date: "2026-12-20", occurs_every_year: false })],
  );
  assert.equal(nextOccurrence(birthday, "2026-12-30"), "2027-01-02");
  assert.equal(nextOccurrence(birthday, "2027-01-02"), "2027-01-02");
  assert.equal(nextOccurrence(once, "2026-12-20"), "2026-12-20");
  assert.equal(nextOccurrence(once, "2026-12-21"), null);
  assert.equal(occurrenceInYear(once, 2027), null);
});

test("unknown birth years (1604) still recur on the month and day", () => {
  const [source] = occasionSources([recipient("r1", "1604-08-15")], []);
  assert.equal(nextOccurrence(source, "2026-12-07"), "2027-08-15");
});

test("the same birthday entered twice is one occasion; distinct occasions are kept", () => {
  const sources = occasionSources(
    [recipient("r1", "1990-06-10"), recipient("r2", null)],
    [
      event("e1", { event_type: "birthday", label: "Sam's birthday", event_date: "2019-06-10" }), // same as profile
      event("e2", { event_type: "birthday", label: "Half birthday", event_date: "2019-12-10" }), // different day
      event("e3"),
      event("e4"), // identical to e3
      event("e5", { label: "anniversary " }), // identical after normalising the label
      event("e6", { label: "First date" }),
      event("e7", { recipient_id: "someone-else" }),
      event("e8", { recipient_id: "r2", event_date: "2026-02-31" }),
      event("e9", { recipient_id: null }),
    ],
  );
  assert.deepEqual(
    sources.map((source) => source.key),
    ["birthday:r1", "event:e2", "event:e3", "event:e6"],
  );
  assert.equal(occasionLabel(sources[0]), "Birthday");
  assert.equal(occasionLabel(sources[3]), "First date");
});

test("date arithmetic is calendar based", () => {
  assert.equal(daysBetween("2026-12-31", "2027-01-07"), 7);
  assert.equal(daysBetween("2027-03-07", "2027-03-14"), 7); // across a DST change
  assert.equal(addDays("2028-02-22", 7), "2028-02-29");
  assert.equal(addDays("2027-01-03", -7), "2026-12-27");
});
