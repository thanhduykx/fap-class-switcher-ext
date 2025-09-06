// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
// Loads the browser modules the way the manifest does: they attach to globalThis.FapSwitcher.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const EXT = "../fap-class-switcher-ext/";
globalThis.FapSwitcherCore = require(`${EXT}schedule_parser.js`);
globalThis.FapSwitcherPlanner = require(`${EXT}combo_planner.js`);
require(`${EXT}fap_api.js`);
require(`${EXT}store.js`);
require(`${EXT}class_rules.js`);

const { state, BUSY_ID } = globalThis.FapSwitcher.store;
const rules = globalThis.FapSwitcher.rules;
const { buildTransferBody } = globalThis.FapSwitcher.api;

const TERM = "term-sp27";
const mon1 = { day: "T2", slot: 1, time: "7:30-9:50", room: "", lecturer: "" };
const tue2 = { day: "T3", slot: 2, time: "10:00-12:20", room: "", lecturer: "" };

function entry(courseId, name, { isFull = false, sessions = [mon1] } = {}) {
  return {
    uniqueKey: `s1::${courseId}`,
    subjectId: "s1",
    subjectCode: "PRN212",
    courseId,
    classShortName: name,
    sessions,
    isFull
  };
}

/** Fresh state for each test: one subject, optionally a saved class and FAP's enrollment. */
function setup({ saved = null, enrolled } = {}) {
  state.selectedTermId = TERM;
  state.activeSubjectId = "s1";
  state.subjects = [{ subjectId: "s1", subjectCode: "PRN212" }];
  state.courseEntries = [];
  state.myClassesByTerm = { [TERM]: saved ? { s1: saved } : {} };
  state.enrollmentByTerm = {};
  state.timetableByTerm = {};
  if (enrolled !== undefined) {
    state.enrollmentByTerm[TERM] = {
      courses: enrolled ? [{ courseId: enrolled.id, subjectCode: "PRN212", group: enrolled.group }] : [],
      checkedAt: 0
    };
  }
}

const transferTo = (courseId, label) => ({ code: "PRN212", label, courseId, sessions: [mon1], source: "transfer" });

test("enrolledCourse: undefined when unknown, null when FAP lists no class, else the class", () => {
  setup();
  assert.equal(rules.enrolledCourse("PRN212"), undefined);
  setup({ enrolled: null });
  assert.equal(rules.enrolledCourse("PRN212"), null);
  setup({ enrolled: { id: "c1", group: "SE1801" } });
  assert.equal(rules.enrolledCourse("prn212").courseId, "c1");
});

test("isEnrolledIn matches by id, or by class name when ids differ", () => {
  setup({ enrolled: { id: "report-id", group: "SE1801" } });
  assert.equal(rules.isEnrolledIn(entry("open-id", "SE1801")), true);
  assert.equal(rules.isEnrolledIn(entry("report-id", "other")), true);
  assert.equal(rules.isEnrolledIn(entry("x", "SE1802")), false);
});

test("isPending without FAP's answer: guessed from the open list", () => {
  setup({ saved: transferTo("c2", "SE1802") });
  assert.equal(rules.isPending(entry("c2", "SE1802")), true, "still listed open");
  assert.equal(rules.isPending(entry("c2", "SE1802", { isFull: true })), false, "gone from the list");
  assert.equal(rules.isPending(entry("c3", "SE1803")), false, "another class");
});

test("isPending with FAP's answer: the report decides", () => {
  setup({ saved: transferTo("c2", "SE1802"), enrolled: { id: "c1", group: "SE1801" } });
  assert.equal(rules.isPending(entry("c2", "SE1802", { isFull: true })), true, "not moved yet, even if full");

  setup({ saved: transferTo("c2", "SE1802"), enrolled: { id: "c2", group: "SE1802" } });
  assert.equal(rules.isPending(entry("c2", "SE1802")), false, "moved");
});

test("isPending is only about requests sent from here", () => {
  setup({ saved: { ...transferTo("c2", "SE1802"), source: "manual" } });
  assert.equal(rules.isPending(entry("c2", "SE1802")), false);
});

test("isMyClass: the saved class or the one FAP reports", () => {
  setup({ saved: { code: "PRN212", label: "se1801", courseId: null, sessions: [mon1], source: "manual" } });
  assert.equal(rules.isMyClass(entry("c1", "SE1801")), true, "by name, case ignored");
  setup({ enrolled: { id: "c9", group: "SE1809" } });
  assert.equal(rules.isMyClass(entry("c9", "SE1809")), true);
  assert.equal(rules.isMyClass(entry("c1", "SE1801")), false);
});

test("optionsForActiveSubject hides the student's own class once it is no longer open", () => {
  setup({ enrolled: { id: "c1", group: "SE1801" } });
  state.courseEntries = [
    entry("c1", "SE1801", { isFull: true }),
    entry("c2", "SE1802", { sessions: [tue2] }),
    entry("c3", "SE1803", { isFull: true })
  ];
  assert.deepEqual(
    rules.optionsForActiveSubject().map((o) => o.entry.courseId),
    ["c2", "c3"]
  );
});

test("weekSessions leaves out one subject and fills in times for hand-ticked hours", () => {
  setup();
  state.courseEntries = [entry("c2", "SE1802", { sessions: [{ ...mon1, time: "7:00-9:15" }] })];
  state.myClassesByTerm[TERM] = {
    s1: { code: "PRN212", label: "", courseId: null, sessions: [{ day: "T2", slot: 1, time: "" }], source: "manual" },
    [BUSY_ID]: { code: "Bận", label: "", courseId: null, sessions: [{ day: "T7", slot: 3, time: "" }], source: "manual" }
  };
  const week = rules.weekSessions(null);
  assert.deepEqual(
    week.map(({ id, day, time, isClass }) => ({ id, day, time, isClass })),
    [
      { id: "s1", day: "T2", time: "7:00-9:15", isClass: true },
      { id: BUSY_ID, day: "T7", time: "", isClass: false }
    ]
  );
  assert.deepEqual(rules.weekSessions("s1").map((s) => s.id), [BUSY_ID]);
});

test("weekSessions counts timetable classes of subjects that cannot be transferred", () => {
  setup({ saved: { code: "PRN212", label: "SE1801", courseId: "c1", sessions: [mon1], source: "fap" } });
  state.timetableByTerm[TERM] = {
    byCode: {
      PRN212: { group: "SE1801", sessions: [mon1] },
      JPD123: { group: "SE1801", sessions: [tue2] }
    },
    checkedAt: 0
  };
  const week = rules.weekSessions("s1");
  assert.deepEqual(week.map(({ id, code, day, isClass }) => ({ id, code, day, isClass })), [
    { id: "timetable:JPD123", code: "JPD123", day: "T3", isClass: true }
  ]);
  // A class of PRN212 meeting at that hour now shows the clash.
  state.courseEntries = [entry("c2", "SE1802", { sessions: [tue2] })];
  const [option] = rules.optionsForActiveSubject();
  assert.deepEqual(option.clashes.map((c) => c.code), ["JPD123"]);
});

test("suggestPlans: only plans better than now, other subjects fixed, day filter followed", () => {
  setup({ saved: { code: "PRN212", label: "SE1801", courseId: "c1", sessions: [mon1], source: "fap" } });
  state.subjects.push({ subjectId: "s2", subjectCode: "SWP391" });
  state.myClassesByTerm[TERM].s2 = { code: "SWP391", label: "SE1902", courseId: "d1", sessions: [tue2], source: "fap" };
  const tue1 = { ...mon1, day: "T3" };
  const wed1 = { ...mon1, day: "T4" };
  // SE1802 clashes with SWP391 (Tue slot 2); SE1803 moves a day but saves none; SE1804 joins Tuesday.
  state.courseEntries = [
    entry("c2", "SE1802", { sessions: [tue2] }),
    entry("c3", "SE1803", { sessions: [wed1] }),
    entry("c4", "SE1804", { sessions: [tue1] })
  ];
  try {
    const result = rules.suggestPlans(["s1"]);
    assert.deepEqual(result.baseline, { violations: 0, studyDays: 2, gaps: 0 });
    assert.deepEqual(result.plans.map((p) => [p.picks[0].label, p.studyDays]), [["SE1804", 1]]);
    // With Tuesday off, nothing better is left.
    state.filters.daysOff = new Set(["T3"]);
    assert.deepEqual(rules.suggestPlans(["s1"]).plans, []);
  } finally {
    state.filters.daysOff = new Set();
  }
});

test("buildTransferBody keeps FAP's hidden fields and adds the request", () => {
  const formCtx = {
    hiddenPairs: [
      ["__RequestVerificationToken", "tok"],
      ["ApplicationTypeId", ""],
      ["Number", "1"]
    ],
    token: "tok",
    applicationTypeId: "type-from-form"
  };
  const body = buildTransferBody(formCtx, {
    mssv: "HE000000",
    reason: "Lý do",
    termId: TERM,
    subjectId: "s1",
    courseId: "c2"
  });
  assert.equal(body.get("__RequestVerificationToken"), "tok");
  assert.equal(body.get("ApplicationTypeId"), "896f9f01-814a-8d72-b71b-d709297ddbdd", "empty field falls back");
  assert.equal(body.get("Number"), "1");
  assert.equal(body.get("Mssv"), "HE000000");
  assert.equal(body.get("Reason"), "Lý do");
  assert.deepEqual(JSON.parse(body.get("FormData")), { termId: TERM, subjectId: "s1", courseId: "c2" });
});

test("buildTransferBody adds the token and type when the form lacks them", () => {
  const body = buildTransferBody(
    { hiddenPairs: [], token: "tok2", applicationTypeId: "type-x" },
    { mssv: "m", reason: "r", termId: "t", subjectId: "s", courseId: "c" }
  );
  assert.equal(body.get("__RequestVerificationToken"), "tok2");
  assert.equal(body.get("ApplicationTypeId"), "type-x");
});

test("loadSaved: old timetable reads are dropped with the classes taken from them", async () => {
  const store = globalThis.FapSwitcher.store;
  const K = store.STORAGE_KEYS;
  const saved = {
    [K.timetableByTerm]: {
      old: { byCode: { MAD101: { group: "SE1701", sessions: [mon1] } }, checkedAt: 1 },
      fresh: { byCode: {}, checkedAt: 1, v: store.TIMETABLE_VERSION }
    },
    [K.myClassesByTerm]: {
      old: {
        s1: { code: "PRN212", label: "SE1701", sessions: [mon1], source: "fap" },
        s2: { code: "SWP391", label: "SE1802", sessions: [tue2], source: "transfer" }
      },
      fresh: { s1: { code: "PRN212", label: "SE1801", sessions: [mon1], source: "fap" } }
    }
  };
  globalThis.chrome = { storage: { local: { get: (_keys, cb) => cb(saved) } } };
  try {
    await store.loadSaved();
  } finally {
    delete globalThis.chrome;
  }
  assert.deepEqual(Object.keys(state.timetableByTerm), ["fresh"]);
  assert.deepEqual(Object.keys(state.myClassesByTerm.old), ["s2"]);
  assert.deepEqual(Object.keys(state.myClassesByTerm.fresh), ["s1"]);
});
