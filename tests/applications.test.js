// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Core = require("../fap-class-switcher-ext/schedule_parser.js");

const page = fs.readFileSync(path.join(__dirname, "fixtures", "applications.html"), "utf8");
const at = (d, m, y, h, min) => new Date(y, m - 1, d, h, min).getTime();

test("parseApplicationsHtml reads each row by column position", () => {
  const apps = Core.parseApplicationsHtml(page);
  assert.equal(apps.length, 4);
  assert.deepEqual(
    apps.map((a) => [a.type, a.status, a.result, a.verdict]),
    [
      ["Xin chuyển lớp", "Đang chờ xử lý", "", "pending"],
      ["Xin chuyển lớp", "Đã xử lý", "Từ chối", "rejected"],
      ["Xin chuyển lớp", "Đã xử lý", "Chấp nhận", "approved"],
      ["Xin cấp bảng điểm", "Đã xử lý", "Đồng ý", "approved"]
    ]
  );
  assert.equal(apps[1].content, "Em xin chuyển lớp & đổi giờ.");
  assert.equal(apps[1].processorNote, "Lớp đã đủ sĩ số");
  assert.equal(apps[0].processorNote, "");
  assert.equal(Date.parse(apps[1].submittedAt), at(12, 1, 2027, 20, 40));
  assert.equal(apps[0].respondedAt, "");
});

test("parseApplicationsHtml: empty list, and pages that are not the list", () => {
  assert.deepEqual(Core.parseApplicationsHtml('<div class="fap-empty-state">Chưa có đơn</div>'), []);
  assert.equal(Core.parseApplicationsHtml("<html><title>Login</title></html>"), null);
});

test("classifyApplicationStatus: negatives win over the words they contain", () => {
  const cases = {
    "Từ chối": "rejected",
    "Không chấp nhận": "rejected",
    "Không được duyệt": "rejected",
    Rejected: "rejected",
    "Chưa duyệt": "pending",
    "Đang xử lý": "pending",
    Pending: "pending",
    "Chấp nhận": "approved",
    "Đã duyệt": "approved",
    Approved: "approved",
    "Đã xử lý": "unknown",
    "—": "unknown",
    "": "unknown"
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(Core.classifyApplicationStatus(text), want, text);
});

test("applicationVerdict: the result decides; a finished status with an odd result stays unknown", () => {
  assert.equal(Core.applicationVerdict({ status: "Đang chờ", result: "" }), "pending");
  assert.equal(Core.applicationVerdict({ status: "Approved", result: "" }), "approved");
  assert.equal(Core.applicationVerdict({ status: "Đã xử lý", result: "Xem ghi chú" }), "unknown");
  assert.equal(Core.applicationVerdict({ status: "Đang chờ", result: "Từ chối" }), "rejected");
});

test("matchSentApplications pairs each sent request with the nearest transfer row", () => {
  const apps = Core.parseApplicationsHtml(page);
  const a = { code: "PRN212", at: at(14, 1, 2027, 9, 4) + 40000 };
  const b = { code: "SWP391", at: at(12, 1, 2027, 20, 41) };
  const lost = { code: "JPD123", at: at(1, 1, 2027, 8, 0) };
  const pairs = Core.matchSentApplications([a, b, lost], apps);
  assert.equal(pairs.get(a).verdict, "pending");
  assert.equal(pairs.get(b).verdict, "rejected");
  assert.equal(pairs.has(lost), false);
  // The transcript request sent at a close time is never taken for a transfer.
  const near = { at: at(5, 1, 2027, 15, 1) };
  assert.equal(Core.matchSentApplications([near], apps).has(near), false);
});

test("isTransferApplication knows the transfer type in both languages", () => {
  assert.equal(Core.isTransferApplication({ type: "Xin chuyển lớp" }), true);
  assert.equal(Core.isTransferApplication({ type: "Request class transfer" }), true);
  assert.equal(Core.isTransferApplication({ type: "Xin cấp bảng điểm" }), false);
});

test("matchSentApplications falls back to the reason text when the type name is unknown", () => {
  const apps = [
    { type: "Loại đơn lạ", content: "Lý do  của em", submittedAt: new Date(2027, 0, 14, 9, 5).toISOString(), verdict: "pending" },
    { type: "Loại đơn lạ", content: "Khác", submittedAt: new Date(2027, 0, 14, 9, 5).toISOString(), verdict: "approved" }
  ];
  const s = { at: new Date(2027, 0, 14, 9, 6).getTime(), reason: "Lý do của em" };
  assert.equal(Core.matchSentApplications([s], apps).get(s), apps[0]);
});
