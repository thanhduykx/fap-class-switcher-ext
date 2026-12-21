// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../fap-class-switcher-ext/schedule_parser.js");

const terms = [
  { value: "fa26", label: "Fall2026" },
  { value: "sp27", label: "Spring2027" },
  { value: "su27", label: "Summer 2027" }
];
const pick = (opts, list = terms) => (Core.chooseDefaultTerm(list, opts) || {}).value;

test("parseTermDates: four-month terms from the label", () => {
  const fall = Core.parseTermDates("Fall2026");
  assert.deepEqual([fall.start.getFullYear(), fall.start.getMonth(), fall.start.getDate()], [2026, 8, 1]);
  assert.deepEqual([fall.end.getFullYear(), fall.end.getMonth(), fall.end.getDate()], [2026, 11, 31]);
  assert.equal(Core.parseTermDates("Summer 2027").start.getMonth(), 4);
  assert.equal(Core.parseTermDates("Hè 2027").start.getMonth(), 4);
  assert.equal(Core.parseTermDates("Học kỳ phụ"), null);
});

test("chooseDefaultTerm: the term running today, else the next one to start", () => {
  assert.equal(pick({ now: new Date(2026, 11, 15) }), "fa26");
  assert.equal(pick({ now: new Date(2027, 1, 10) }), "sp27");
  assert.equal(pick({ now: new Date(2027, 5, 1) }), "su27");
  // Between listed terms (Spring is not offered): the next one.
  assert.equal(pick({ now: new Date(2027, 1, 10) }, [terms[0], terms[2]]), "su27");
});

test("chooseDefaultTerm: FAP's form, then the saved pick, then FAP's default win over dates", () => {
  const flagged = terms.map((t) => ({ ...t, isDefault: t.value === "su27" }));
  const now = new Date(2026, 11, 15);
  assert.equal(pick({ now, pageValue: "sp27", savedValue: "fa26" }, flagged), "sp27");
  assert.equal(pick({ now, savedValue: "sp27" }, flagged), "sp27");
  assert.equal(pick({ now, savedValue: "gone" }, flagged), "su27");
  assert.equal(pick({ now }, flagged), "su27");
});

test("chooseDefaultTerm: unreadable labels fall back to the last term; nothing for no terms", () => {
  assert.equal(pick({ now: new Date(2027, 0, 1) }, [{ value: "a", label: "X" }, { value: "b", label: "Y" }]), "b");
  assert.equal(Core.chooseDefaultTerm([], {}), null);
  assert.equal(Core.chooseDefaultTerm(null), null);
});

const ymd = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];

test("planTimetableWeeks: a term not started yet is read from its first week, not this one", () => {
  // Mid-December 2026, still Fall 2026: Spring 2027 must not read this week.
  const { mondays, range } = Core.planTimetableWeeks("Spring2027", { now: new Date(2026, 11, 16), maxWeeks: 6 });
  assert.deepEqual(ymd(mondays[0]), [2026, 12, 28]); // the week holding 1 January
  assert.equal(mondays.length, 6);
  assert.deepEqual(ymd(range.start), [2027, 1, 1]);
});

test("planTimetableWeeks: a running term from this week; a past term from its start, never past its end", () => {
  const running = Core.planTimetableWeeks("Fall2026", { now: new Date(2026, 11, 16), maxWeeks: 6 });
  assert.deepEqual(ymd(running.mondays[0]), [2026, 12, 14]);
  assert.deepEqual(running.mondays.map(ymd), [[2026, 12, 14], [2026, 12, 21], [2026, 12, 28]]);
  const past = Core.planTimetableWeeks("Fall2026", { now: new Date(2027, 1, 10), maxWeeks: 2 });
  assert.deepEqual(past.mondays.map(ymd), [[2026, 8, 31], [2026, 9, 7]]);
});

test("planTimetableWeeks: a label without dates reads from this week, with no date limit", () => {
  const { mondays, range } = Core.planTimetableWeeks("Học kỳ phụ", { now: new Date(2026, 11, 16), maxWeeks: 2 });
  assert.equal(range, null);
  assert.deepEqual(mondays.map(ymd), [[2026, 12, 14], [2026, 12, 21]]);
});

test("sessionDate: the day of the week a session falls on", () => {
  const monday = new Date(2026, 11, 28);
  assert.deepEqual(ymd(Core.sessionDate(monday, "T2")), [2026, 12, 28]);
  assert.deepEqual(ymd(Core.sessionDate(monday, "T6")), [2027, 1, 1]);
  assert.deepEqual(ymd(Core.sessionDate(monday, "CN")), [2027, 1, 3]);
  assert.equal(Core.sessionDate(monday, "X"), null);
});
