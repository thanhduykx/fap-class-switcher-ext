// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Core = require("../fap-class-switcher-ext/schedule_parser.js");

const week = fs.readFileSync(path.join(__dirname, "fixtures", "timetable-week.partial.html"), "utf8");

test("parseWeekTimetableHtml reads every class of the week grid", () => {
  const parsed = Core.parseWeekTimetableHtml(week);
  assert.equal(parsed.empty, false);
  assert.deepEqual(parsed.sessions, [
    { day: "T2", date: "12/01", slot: 1, time: "7:00-9:15", code: "PRN212", group: "SE1801", room: "BE-101", lecturer: "AnhNT" },
    { day: "T4", date: "14/01", slot: 1, time: "7:00-9:15", code: "PRN212", group: "SE1801", room: "BE-101", lecturer: "" },
    { day: "T6", date: "16/01", slot: 3, time: "12:30-14:45", code: "SWP391", group: "SE1802", room: "AL-201", lecturer: "" },
    { day: "T6", date: "16/01", slot: 3, time: "12:30-14:45", code: "VNR202", group: "SE1801 - Online", room: "", lecturer: "" }
  ]);
});

test("parseWeekTimetableHtml ignores the mobile cards below the grid", () => {
  const codes = Core.parseWeekTimetableHtml(week).sessions.map((s) => s.code);
  assert.equal(codes.filter((c) => c === "PRN212").length, 2);
});

test("parseWeekTimetableHtml: empty week, and pages that are not a timetable", () => {
  assert.deepEqual(Core.parseWeekTimetableHtml('<div class="fap-empty-state">Không có lịch</div>'), {
    empty: true,
    sessions: []
  });
  assert.equal(Core.parseWeekTimetableHtml("<html><title>Login</title></html>"), null);
  assert.equal(Core.parseWeekTimetableHtml(week.replace(/<th scope="col" class="text-center">Chủ nhật \(18\/01\)<\/th>/, "")), null);
});

test("normalizeTimeRange accepts FAP v2 and old formats", () => {
  assert.equal(Core.normalizeTimeRange("12h30-14h45"), "12:30-14:45");
  assert.equal(Core.normalizeTimeRange("07:30 - 09:50"), "7:30-9:50");
  assert.equal(Core.normalizeTimeRange("soon"), "");
});

test("findOpenings: full before and open now, or new; never skipped subjects", () => {
  const e = (key, subjectId, isFull) => ({ uniqueKey: key, subjectId, isFull });
  const before = [e("a", "s1", true), e("b", "s1", false), e("c", "s2", true)];
  const after = [e("a", "s1", false), e("b", "s1", false), e("c", "s2", false), e("d", "s1", false), e("x", "s1", true)];
  assert.deepEqual(Core.findOpenings(before, after, []).map((x) => x.uniqueKey), ["a", "c", "d"]);
  assert.deepEqual(Core.findOpenings(before, after, new Set(["s2"])).map((x) => x.uniqueKey), ["a", "d"]);
});
