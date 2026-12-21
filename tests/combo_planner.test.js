// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { planCombinations, countGaps } = require("../fap-class-switcher-ext/combo_planner.js");

const SLOT_TIMES = { 1: "7:30-9:50", 2: "10:00-12:20", 3: "12:50-15:10", 4: "15:20-17:40" };
const s = (day, slot) => ({ day, slot, time: SLOT_TIMES[slot], room: "", lecturer: "" });
const cls = (subjectId, name, sessions) => ({
  subjectId,
  subjectCode: subjectId.toUpperCase(),
  courseId: `${subjectId}-${name}`,
  classShortName: name,
  sessions,
  isFull: false
});
const names = (plan) => plan.picks.map((p) => `${p.subjectCode}:${p.keep ? "keep" : p.label}`).sort();

// PRN now on Mon+Wed, SWP now on Tue+Thu: four days. Fixed JPD on Mon slot 3.
const subjects = [
  {
    subjectId: "prn",
    subjectCode: "PRN",
    current: { label: "A1", sessions: [s("T2", 1), s("T4", 1)] },
    options: [cls("prn", "A2", [s("T3", 1), s("T5", 1)]), cls("prn", "A3", [s("T2", 2), s("T4", 2)])]
  },
  {
    subjectId: "swp",
    subjectCode: "SWP",
    current: { label: "B1", sessions: [s("T3", 2), s("T5", 2)] },
    options: [cls("swp", "B2", [s("T2", 1), s("T4", 1)]), cls("swp", "B3", [s("T2", 2), s("T4", 2)])]
  }
];
const fixed = [{ ...s("T2", 3), code: "JPD", isClass: true }];

test("planCombinations: fewest days first, then fewest requests", () => {
  const { plans, truncated } = planCombinations({ subjects, fixed });
  assert.equal(truncated, false);
  // Two days are possible by moving SWP to B3 (Mon+Wed slot 2) next to PRN A1.
  assert.deepEqual(names(plans[0]), ["PRN:keep", "SWP:B3"]);
  assert.equal(plans[0].studyDays, 2);
  assert.equal(plans[0].changes, 1);
  // Every plan is free of clashes and of the fixed class.
  for (const plan of plans) {
    const all = [...fixed, ...plan.picks.flatMap((p) => p.sessions)];
    const keys = all.map((x) => `${x.day}-${x.slot}`);
    assert.equal(new Set(keys).size, keys.length);
  }
});

test("planCombinations never puts two classes at the same time", () => {
  const { plans } = planCombinations({ subjects, fixed, maxPlans: 10 });
  assert.ok(plans.every((p) => !(names(p).includes("PRN:A3") && names(p).includes("SWP:B3"))));
  assert.ok(plans.every((p) => !(names(p).includes("PRN:keep") && names(p).includes("SWP:B2"))));
});

test("planCombinations: wishes leave out new classes and count against kept ones", () => {
  const noMonday = (x) => !x.sessions.some((y) => y.day === "T2");
  const { plans } = planCombinations({ subjects, fixed: [], accept: noMonday });
  // Moving PRN to A2 (Tue+Thu) keeps Monday free; SWP stays.
  assert.deepEqual(names(plans[0]), ["PRN:A2", "SWP:keep"]);
  assert.equal(plans[0].violations, 0);
  assert.ok(plans.every((p) => !p.picks.some((x) => !x.keep && x.sessions.some((y) => y.day === "T2"))));
});

test("planCombinations stops at the node limit and says so", () => {
  const many = Array.from({ length: 6 }, (_, i) => ({
    subjectId: `x${i}`,
    subjectCode: `X${i}`,
    current: null,
    options: Array.from({ length: 6 }, (_, j) => cls(`x${i}`, `C${j}`, [s(["T2", "T3", "T4", "T5", "T6", "T7"][j], (i % 4) + 1)]))
  }));
  const { truncated, plans } = planCombinations({ subjects: many, maxNodes: 50 });
  assert.equal(truncated, true);
  assert.ok(plans.length <= 3);
});

test("countGaps counts empty slots between classes of a day", () => {
  assert.equal(countGaps([s("T2", 1), s("T2", 4), s("T3", 2)]), 2);
  assert.equal(countGaps([]), 0);
});
