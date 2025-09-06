// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Core = require("../fap-class-switcher-ext/schedule_parser.js");

const page = fs.readFileSync(path.join(__dirname, "fixtures", "student-classes.html"), "utf8");

test("parseClassListHtml finds the columns by their headers", () => {
  const rows = Core.parseClassListHtml(page);
  assert.deepEqual(
    rows.map((r) => [r.className, r.courseId, r.studentCount, r.capacity, r.status]),
    [
      ["SE1801", "c-se1801", 28, null, "Đang mở"],
      ["SE1802", "c-se1802", 35, 35, "Đã đủ"],
      ["SE1801", "", null, null, "Đang mở"]
    ]
  );
  assert.equal(rows[0].detailHref, "/StudentClasses/Detail/c-se1801?termId=term-sp27&returnUrl=%2FStudentClasses");
  // Only FAP's own detail pages are kept as links.
  assert.equal(rows[2].detailHref, "");
});

test("parseClassListHtml reads English headers in another order", () => {
  const html = `<table><thead><tr><th>Subject</th><th>Status</th><th>Students</th><th>Class</th></tr></thead>
    <tbody><tr><td>OSG202</td><td>Open</td><td>12</td><td><a href="/StudentClasses/Detail/abc">SE1905</a></td></tr></tbody></table>`;
  assert.deepEqual(Core.parseClassListHtml(html), [
    { courseId: "abc", detailHref: "/StudentClasses/Detail/abc", subjectText: "OSG202", className: "SE1905", studentCount: 12, capacity: null, startDate: "", endDate: "", status: "Open" }
  ]);
});

test("parseClassListHtml: empty table, and pages without the list", () => {
  assert.deepEqual(
    Core.parseClassListHtml("<table><thead><tr><th>Lớp</th><th>Sĩ số</th></tr></thead><tbody></tbody></table>"),
    []
  );
  assert.equal(Core.parseClassListHtml("<table><thead><tr><th>Tên</th><th>Điểm</th></tr></thead></table>"), null);
  assert.equal(Core.parseClassListHtml("<html><title>Login</title></html>"), null);
});

test("findClassListRow: by course id, else by class name within the subject", () => {
  const rows = Core.parseClassListHtml(page);
  const prn = (courseId, classShortName) => ({ courseId, classShortName, subjectCode: "PRN212" });
  assert.equal(Core.findClassListRow(prn("c-se1802", "whatever"), rows).studentCount, 35);
  assert.equal(Core.findClassListRow(prn("other-id", "SE1801"), rows).studentCount, 28);
  // SE1801 of SWP391 is a different class than SE1801 of PRN212.
  assert.equal(Core.findClassListRow({ courseId: "x", classShortName: "SE1801", subjectCode: "SWP391" }, rows).studentCount, null);
  assert.equal(Core.findClassListRow(prn("x", "SE1999"), rows), null);
});

test("mentionsSubject needs the whole code", () => {
  assert.equal(Core.mentionsSubject("Basic (PRN212)", "PRN212"), true);
  assert.equal(Core.mentionsSubject("PRN2120 lab", "PRN212"), false);
  assert.equal(Core.mentionsSubject("prn212 - Basic", "PRN212"), true);
});
