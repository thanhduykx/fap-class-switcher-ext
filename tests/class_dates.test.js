// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Core = require("../fap-class-switcher-ext/schedule_parser.js");

const attendance = fs.readFileSync(path.join(__dirname, "fixtures", "attendance-sessions.partial.html"), "utf8");
const T4_SLOT4 = { day: "T4", slot: 4, time: "15:20-17:40" };

test("parseScheduleDescription keeps the dates of dated lines, one session per weekly slot", () => {
  const sessions = Core.parseScheduleDescription(
    [
      "Wed: Slot: 4 - Time: (15:20-17:40) - RoomNo: BE-404 - Lecture: D - 10/03/2027",
      "Wed: Slot: 4 - Time: (15:20-17:40) - RoomNo: BE-404 - Lecture: D - 03/03/2027",
      "Fri: Slot: 1 - Time: (7:30-9:50) - RoomNo: BE-101 - Lecture: D"
    ].join("\n")
  );
  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions[0].dates, ["2027-03-03", "2027-03-10"]);
  assert.equal(sessions[1].dates, undefined);
  assert.equal(sessions[0].lecturer, "D");
  assert.equal(sessions[0].room, "BE-404");
  assert.deepEqual(Core.classDateSpan(sessions), { from: "2027-03-03", to: "2027-03-10" });
  assert.equal(Core.formatDateSpan(Core.classDateSpan(sessions)), "03/03 – 10/03");
});

test("overlapInfo: same weekday and hours in different blocks is no clash", () => {
  const block1 = { ...T4_SLOT4, dates: ["2027-01-06", "2027-01-13"] };
  const block2 = { ...T4_SLOT4, dates: ["2027-03-03", "2027-03-10"] };
  assert.equal(Core.overlapInfo(block1, block2), null);
  assert.deepEqual(Core.overlapInfo(block1, { ...T4_SLOT4, dates: ["2027-01-13"] }), { certain: true });

  // Ranges from the class list: they must share a Wednesday.
  const listed = (from, to) => ({ ...T4_SLOT4, from, to });
  assert.equal(Core.overlapInfo(block1, listed("2027-03-01", "2027-04-30")), null);
  assert.deepEqual(Core.overlapInfo(block1, listed("2027-01-04", "2027-02-26")), { certain: true });
  assert.equal(Core.overlapInfo(listed("2027-01-04", "2027-01-05"), listed("2027-01-04", "2027-01-05")), null);
  assert.deepEqual(Core.overlapInfo(listed("2027-01-04", "2027-02-26"), listed("2027-02-01", "2027-04-30")), {
    certain: true
  });
});

test("overlapInfo: without dates it is only a maybe; busy hours always count", () => {
  assert.deepEqual(Core.overlapInfo(T4_SLOT4, { ...T4_SLOT4, dates: ["2027-03-03"] }), { certain: false });
  assert.deepEqual(Core.overlapInfo(T4_SLOT4, T4_SLOT4), { certain: false });
  assert.deepEqual(Core.overlapInfo({ ...T4_SLOT4, isClass: false }, { ...T4_SLOT4, dates: ["2027-03-03"] }), {
    certain: true
  });
  assert.equal(Core.overlapInfo(T4_SLOT4, { day: "T4", slot: 3, time: "12:50-15:10" }), null);
  assert.equal(Core.sessionsOverlap(T4_SLOT4, T4_SLOT4), true);
});

test("parseAttendanceSessionsHtml reads date, weekday, time and room", () => {
  assert.deepEqual(Core.parseAttendanceSessionsHtml(attendance), [
    { date: "2027-01-06", day: "T4", time: "15:20-17:40", room: "DE-301" },
    { date: "2027-01-13", day: "T4", time: "15:20-17:40", room: "DE-301" },
    { date: "2027-01-16", day: "T7", time: "07:30-09:50", room: "DE-302" }
  ]);
  assert.deepEqual(
    Core.parseAttendanceSessionsHtml('<table class="table attendance-session-sheet"><thead></thead><tbody></tbody></table>'),
    []
  );
  assert.equal(Core.parseAttendanceSessionsHtml("<select id='attendance-report-course'></select>"), null);
});

test("withMeetingDates gives each weekly session the dates that fall on it", () => {
  const meetings = Core.parseAttendanceSessionsHtml(attendance);
  const [wed, sat, mon] = Core.withMeetingDates(
    [T4_SLOT4, { day: "T7", slot: 1, time: "7:30-9:50" }, { day: "T2", slot: 1, time: "7:30-9:50" }],
    meetings
  );
  assert.deepEqual(wed.dates, ["2027-01-06", "2027-01-13"]);
  assert.deepEqual(sat.dates, ["2027-01-16"]);
  assert.equal(mon.dates, undefined);
  assert.deepEqual(Core.withMeetingDates([T4_SLOT4], null), [T4_SLOT4]);
});

test("rankOptions: no clash, then a maybe, then a sure clash", () => {
  const busy = [{ ...T4_SLOT4, code: "JPD123", isClass: true, dates: ["2027-01-06", "2027-01-13"] }];
  const entry = (name, session) => ({ classShortName: name, isFull: false, sessions: [session] });
  const ranked = Core.rankOptions(
    [
      entry("SURE", { ...T4_SLOT4, dates: ["2027-01-13"] }),
      entry("MAYBE", T4_SLOT4),
      entry("OTHERBLOCK", { ...T4_SLOT4, dates: ["2027-03-03"] })
    ],
    busy
  );
  assert.deepEqual(
    ranked.map((o) => [o.entry.classShortName, o.clashes.map((c) => c.certain)]),
    [["OTHERBLOCK", []], ["MAYBE", [false]], ["SURE", [true]]]
  );
});

test("parseClassListHtml reads first and last day columns", () => {
  const html = `<table><thead><tr><th>Lớp</th><th>Sĩ số</th><th>Ngày bắt đầu</th><th>Ngày kết thúc</th></tr></thead>
    <tbody><tr><td>SE1805</td><td>20</td><td>04/01/2027</td><td>26/02/2027</td></tr></tbody></table>`;
  const [row] = Core.parseClassListHtml(html);
  assert.equal(row.studentCount, 20);
  assert.equal(row.startDate, "2027-01-04");
  assert.equal(row.endDate, "2027-02-26");
});
