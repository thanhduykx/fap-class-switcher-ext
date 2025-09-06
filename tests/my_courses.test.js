// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Core = require("../fap-class-switcher-ext/schedule_parser.js");

const partial = fs.readFileSync(path.join(__dirname, "fixtures", "attendance-report.partial.html"), "utf8");

test("parseMyCoursesHtml reads the selected term and the student's own classes", () => {
  const mine = Core.parseMyCoursesHtml(partial);
  assert.equal(mine.selectedTermId, "term-sp27");
  assert.deepEqual(mine.terms, [
    { id: "term-sp27", label: "Spring2027" },
    { id: "term-fa26", label: "Fall2026" }
  ]);
  assert.deepEqual(
    mine.courses.map(({ courseId, termId, subjectCode, group }) => ({ courseId, termId, subjectCode, group })),
    [
      { courseId: "course-prn-1", termId: "term-sp27", subjectCode: "PRN212", group: "SE1801" },
      { courseId: "course-swp-2", termId: "term-sp27", subjectCode: "SWP391", group: "SE1802" },
      { courseId: "course-vnr-3", termId: "term-sp27", subjectCode: "VNR202", group: "SE1801" }
    ]
  );
});

test("parseMyCoursesHtml decodes encoded Vietnamese subject names", () => {
  const vnr = Core.parseMyCoursesHtml(partial).courses[2];
  assert.equal(vnr.label, "Lịch sử Đảng (VNR202) (SE1801)");
});

test("parseMyCoursesHtml also reads the grade report pickers", () => {
  const html = partial.replace(/attendance-report-/g, "grade-report-");
  assert.equal(Core.parseMyCoursesHtml(html).courses.length, 3);
});

test("parseMyCoursesHtml: no picker means unknown, empty state means no class", () => {
  assert.equal(Core.parseMyCoursesHtml("<html><title>Login</title></html>"), null);
  assert.equal(Core.parseMyCoursesHtml(undefined), null);
  assert.deepEqual(Core.parseMyCoursesHtml('<div class="fap-empty-state">No data</div>'), {
    selectedTermId: null,
    terms: [],
    courses: []
  });
});

test("parseMyCoursesHtml: a term picker without selection gives no selected term", () => {
  const html = partial.replace(' selected="selected">\n                                        Spring2027', ">Spring2027");
  assert.equal(Core.parseMyCoursesHtml(html).selectedTermId, null);
});

test("parseCourseLabel keeps parentheses inside the subject name", () => {
  assert.deepEqual(Core.parseCourseLabel("Japanese (Elementary 1) (JPD113) (SE1801)"), {
    subjectCode: "JPD113",
    group: "SE1801"
  });
  assert.deepEqual(Core.parseCourseLabel("No code here"), { subjectCode: "", group: "" });
  assert.equal(Core.parseCourseLabel("Odd (not a code) (G1)").subjectCode, "");
});

test("decodeHtmlEntities handles named, decimal and hex entities", () => {
  assert.equal(Core.decodeHtmlEntities("a &amp; b &lt;c&gt; &#272;&#x1EA3; &bogus;"), "a & b <c> Đả &bogus;");
});
