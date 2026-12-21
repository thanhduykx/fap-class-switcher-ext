// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../fap-class-switcher-ext/schedule_parser.js");

const FAP = "https://fap.fpt.edu.vn";
const CREATE = `${FAP}/Application/Create?applicationTypeId=x`;

test("parseScheduleDescription reads day, slot, time, room and lecturer", () => {
  const sessions = Core.parseScheduleDescription(
    "Tue: Slot: 2 - Time: (10:00-12:20) - RoomNo: BE-319 - Lecture: AnhNT  \n" +
      "Thu: Slot: 1 - Time: (7:30-9:50) - RoomNo: BE-408 - Lecture:  "
  );
  assert.deepEqual(
    sessions.map(({ day, slot, time, room, lecturer }) => ({ day, slot, time, room, lecturer })),
    [
      { day: "T3", slot: 2, time: "10:00-12:20", room: "BE-319", lecturer: "AnhNT" },
      { day: "T5", slot: 1, time: "7:30-9:50", room: "BE-408", lecturer: "" }
    ]
  );
});

test("classLecturers lists each named lecturer once, in teaching order", () => {
  const sessions = Core.parseScheduleDescription(
    "Mon: Slot: 1 - RoomNo: AL-201 - Lecture: HoaPT\n" +
      "Tue: Slot: 2 - RoomNo: BE-319 - Lecture:  \n" +
      "Wed: Slot: 3 - RoomNo: BE-408 - Lecture: AnhNT - 10/03/2027\n" +
      "Thu: Slot: 4 - RoomNo: BE-408 - Lecture: hoapt"
  );
  assert.deepEqual(Core.classLecturers(sessions), ["HoaPT", "AnhNT"]);
  assert.deepEqual(Core.classLecturers([{ lecturer: "" }, { lecturer: "   " }, {}]), []);
  assert.deepEqual(Core.classLecturers(null), []);
});

test("parseScheduleDescription falls back to the standard slot time and skips junk", () => {
  const sessions = Core.parseScheduleDescription("Mon: Slot: 3 - RoomNo: AL-201\nnot a schedule\nFri: Slot: 99");
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].time, Core.DEFAULT_SLOT_TIMES[3]);
  assert.deepEqual(Core.parseScheduleDescription(null), []);
});

test("sessionsOverlap compares real hours, not just slot numbers", () => {
  const sat2Short = { day: "T7", slot: 2, time: "9:10-10:40" };
  const sat1 = { day: "T7", slot: 1, time: "7:30-9:50" };
  const sat2 = { day: "T7", slot: 2, time: "10:00-12:20" };
  assert.equal(Core.sessionsOverlap(sat2Short, sat1), true);
  assert.equal(Core.sessionsOverlap(sat1, sat2), false);
  assert.equal(Core.sessionsOverlap(sat1, { ...sat1, day: "T6" }), false);
});

test("rankOptions puts open, clash-free, fewer-day classes first", () => {
  const entry = (name, sessions, isFull = false) => ({ classShortName: name, sessions, isFull });
  const busy = [{ day: "T2", slot: 1, time: "7:30-9:50", code: "PRN212", isClass: true }];
  const ranked = Core.rankOptions(
    [
      entry("FULL", [{ day: "T2", slot: 2, time: "10:00-12:20" }], true),
      entry("CLASH", [{ day: "T2", slot: 1, time: "7:30-9:50" }]),
      entry("NEWDAY", [{ day: "T4", slot: 2, time: "10:00-12:20" }]),
      entry("SAMEDAY", [{ day: "T2", slot: 2, time: "10:00-12:20" }])
    ],
    busy
  );
  assert.deepEqual(
    ranked.map((o) => o.entry.classShortName),
    ["SAMEDAY", "NEWDAY", "CLASH", "FULL"]
  );
  // Neither side has dates: the block is unknown, so the clash is only possible.
  assert.deepEqual(ranked[2].clashes, [{ day: "T2", slot: 1, code: "PRN212", certain: false }]);
});

test("isCourseOfTerm accepts both 'Spring2027' and 'Spring 2027'", () => {
  assert.equal(Core.isCourseOfTerm("SE1801 — Spring2027", "Spring2027"), true);
  assert.equal(Core.isCourseOfTerm("SE1801 — Spring2027", "Spring 2027"), true);
  assert.equal(Core.isCourseOfTerm("SE1801 - Fall2026", "Spring2027"), false);
  assert.equal(Core.isCourseOfTerm("SE1801", "Spring2027"), true);
  assert.equal(Core.isCourseOfTerm("SE1801 — Fall2026", ""), true);
});

test("pruneKnownCourses drops stale courses and empty subjects and terms", () => {
  const day = 24 * 60 * 60 * 1000;
  const now = 100 * day;
  const known = {
    T1: {
      S1: { fresh: { lastSeenOpenAt: now - day }, stale: { lastSeenOpenAt: now - 40 * day } },
      S2: { broken: {} }
    },
    OLD: { S9: { c: { lastSeenOpenAt: now - 90 * day } } },
    BAD: null
  };
  Core.pruneKnownCourses(known, now, 30 * day);
  assert.deepEqual(known, { T1: { S1: { fresh: { lastSeenOpenAt: now - day } } } });
});

test("analyzeSubmitResponse: success toast wins", () => {
  const verdict = Core.analyzeSubmitResponse({
    status: 200,
    url: CREATE,
    redirected: false,
    htmlText: `<script>sessionStorage.setItem("toast_message", "Tạo đơn thành công");sessionStorage.setItem("toast_type", "success");</script>`
  });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.message, "Tạo đơn thành công");
});

test("analyzeSubmitResponse: redirect into the application area is success", () => {
  const verdict = Core.analyzeSubmitResponse({
    status: 200,
    url: `${FAP}/Application/Index`,
    redirected: true,
    htmlText: "<title>FAP</title>"
  });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.reasonType, "SUCCESS");
});

test("analyzeSubmitResponse: redirect to an error page is not success", () => {
  for (const [url, html] of [
    [`${FAP}/Home/Error`, "<h1>Something went wrong</h1>"],
    [`${FAP}/Error.aspx`, ""],
    [`${FAP}/Application/Index`, "<title>Error - FAP</title>"]
  ]) {
    const verdict = Core.analyzeSubmitResponse({ status: 200, url, redirected: true, htmlText: html });
    assert.equal(verdict.ok, false, url);
    assert.equal(verdict.reasonType, "SERVER_ERROR", url);
  }
});

test("analyzeSubmitResponse: redirect anywhere else is unconfirmed", () => {
  const verdict = Core.analyzeSubmitResponse({
    status: 200,
    url: `${FAP}/Student.aspx`,
    redirected: true,
    htmlText: "<title>FAP</title>"
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reasonType, "UNCONFIRMED");
});

test("analyzeSubmitResponse: login page or Cloudflare means auth problem", () => {
  const login = Core.analyzeSubmitResponse({
    status: 200,
    url: `${FAP}/Account/Login`,
    redirected: true,
    htmlText: ""
  });
  assert.equal(login.reasonType, "AUTH_OR_CLOUDFLARE");
  const cf = Core.analyzeSubmitResponse({ status: 403, url: CREATE, redirected: false, htmlText: "Just a moment..." });
  assert.equal(cf.reasonType, "AUTH_OR_CLOUDFLARE");
});

test("analyzeSubmitResponse: validation errors, full class detection", () => {
  const html = `<div class="validation-summary-errors"><ul><li>Lớp đã đầy</li></ul></div>`;
  const full = Core.analyzeSubmitResponse({ status: 200, url: CREATE, redirected: false, htmlText: html });
  assert.equal(full.reasonType, "CLASS_FULL");

  const other = Core.analyzeSubmitResponse({
    status: 200,
    url: CREATE,
    redirected: false,
    htmlText: `<span class="field-validation-error">Lý do bắt buộc</span>`
  });
  assert.equal(other.reasonType, "SERVER_ERROR");
  assert.equal(other.message, "Lý do bắt buộc");
});

test("analyzeSubmitResponse: back on the form, the request list decides", () => {
  const onForm = (extra) =>
    Core.analyzeSubmitResponse({ status: 200, url: CREATE, redirected: true, htmlText: "<form></form>", ...extra });

  // FAP saved it; the class left the open list because the student is in it now.
  const saved = onForm({ courseStillOpenAfter: false, applicationRecorded: true });
  assert.equal(saved.ok, true);
  assert.equal(saved.reasonType, "SUCCESS");

  assert.equal(onForm({ courseStillOpenAfter: true, applicationRecorded: false }).reasonType, "STAYED_ON_FORM");
  assert.equal(onForm({ courseStillOpenAfter: false, applicationRecorded: false }).reasonType, "CLASS_FULL");
  // The list could not be read: never "full", never "done".
  const unknown = onForm({ courseStillOpenAfter: false });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reasonType, "UNCONFIRMED");
});

test("applicationAdded counts transfer requests sent around that time", () => {
  const at = Date.parse("2027-01-05T09:30:20");
  const row = (submittedAt, type = "Xin chuyển lớp", content = "") => ({ type, content, submittedAt });
  const old = row("2027-01-01T08:00:00");
  const sent = { at, reason: "Trùng lịch" };
  assert.equal(Core.applicationAdded([old], [row("2027-01-05T09:30:00"), old], sent), true);
  assert.equal(Core.applicationAdded([old], [old], sent), false);
  // A request sent a minute earlier was already there: nothing new.
  const earlier = row("2027-01-05T09:29:00");
  assert.equal(Core.applicationAdded([earlier], [earlier], sent), false);
  // Another type of request with the same reason counts; one with another reason does not.
  assert.equal(Core.applicationAdded([], [row("2027-01-05T09:30:00", "Đơn khác", "trùng  lịch")], sent), true);
  assert.equal(Core.applicationAdded([], [row("2027-01-05T09:30:00", "Đơn khác", "Việc riêng")], sent), false);
  assert.equal(Core.applicationAdded(null, [], sent), undefined);
});

test("analyzeSubmitResponse: HTTP 5xx is an HTTP error", () => {
  const verdict = Core.analyzeSubmitResponse({ status: 500, url: CREATE, redirected: false, htmlText: "" });
  assert.equal(verdict.reasonType, "HTTP_ERROR");
});
