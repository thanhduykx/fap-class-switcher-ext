// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function (App) {
  "use strict";

  // Talks to FAP: endpoints, JSON and HTML requests, the transfer form and its token.
  // Knows nothing about the panel or saved data.

  const Core = globalThis.FapSwitcherCore;

  const TRANSFER_APP_TYPE_ID = "896f9f01-814a-8d72-b71b-d709297ddbdd";

  const TRANSFER_CREATE_PATH = `/Application/Create?applicationTypeId=${TRANSFER_APP_TYPE_ID}`;

  // FAP's own page for swapping classes with a named student (when a class is full).
  const CROSS_CLASS_CHANGE_PATH = "/CrossClassChange/Create";

  /** Pages the extension adds to: which one is open now. */
  function currentPage(loc = window.location) {
    const path = loc.pathname.toLowerCase();
    if (path.startsWith("/application/create") && loc.search.toLowerCase().includes(TRANSFER_APP_TYPE_ID)) {
      return "transferForm";
    }
    if (path === "/weeklytimetable" || path.startsWith("/weeklytimetable/")) return "timetable";
    return "other";
  }

  const DEFAULT_ENDPOINTS = {
    terms: "/Application/GetFormSchemaTerms",
    subjects: "/Application/GetFormSchemaPlacedSubjectsNoPresentAttendance",
    openCourses: "/Application/GetFormSchemaOpenCoursesBySubjectExcludingStudentCourse",
    createPost: "/Application/Create",
    // Its term and course pickers list the classes the student is in.
    myCoursesReport: "/Report/Attendance",
    // One week of the student's own classes, as an HTML partial.
    weekTimetable: "/WeeklyTimetable/WeekPartial",
    // The student's own applications, newest first.
    applications: "/Application",
    // Classes of a term with their student counts, and a page per class.
    classList: "/StudentClasses"
  };

  function resolveEndpointsFromDom(doc) {
    const rootDoc = doc || document;
    const form = rootDoc.getElementById("test-create-app-form");
    if (!form) {
      return { ...DEFAULT_ENDPOINTS };
    }
    return {
      terms: form.getAttribute("data-form-schema-terms-url") || DEFAULT_ENDPOINTS.terms,
      subjects:
        form.getAttribute("data-form-schema-placed-subjects-no-present-attendance-url") ||
        DEFAULT_ENDPOINTS.subjects,
      openCourses:
        form.getAttribute("data-form-schema-open-courses-excluding-student-course-url") ||
        DEFAULT_ENDPOINTS.openCourses,
      createPost: form.getAttribute("action") || DEFAULT_ENDPOINTS.createPost
    };
  }

  function httpError(message, status) {
    const err = new Error(message);
    err.status = status;
    return err;
  }

  async function fetchJsonSameOrigin(url) {
    const separator = url.includes("?") ? "&" : "?";
    const bustUrl = `${url}${separator}_ts=${Date.now()}`;
    const resp = await fetch(bustUrl, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest"
      }
    });

    if (resp.status === 401 || resp.status === 403) {
      throw httpError(
        `HTTP ${resp.status} - Phiên FAP hết hạn hoặc vướng xác minh Cloudflare. Hãy F5 lại trang FAP.`,
        resp.status
      );
    }
    if (resp.status === 429) {
      throw httpError("FAP báo gọi quá nhiều lần (HTTP 429). Hãy chờ vài phút rồi tải lại.", 429);
    }
    if (!resp.ok) {
      throw httpError(`HTTP ${resp.status} khi gọi ${url}`, resp.status);
    }

    const contentType = resp.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      const text = await resp.text();
      if (/Account\/Login|Auth\/Login|Đăng nhập với FeID|Thực hiện xác minh bảo mật|Just a moment/i.test(text)) {
        throw new Error("Phiên đăng nhập FAP đã hết hạn hoặc vướng Cloudflare.");
      }
      throw new Error("Phản hồi không phải JSON. Hãy F5 lại trang FAP.");
    }

    return resp.json();
  }

  function extractFormContextFromDoc(doc) {
    const form =
      doc.getElementById("test-create-app-form") ||
      doc.querySelector('form[action*="/Application/Create"]');
    if (!form) {
      return null;
    }

    const hiddenPairs = [];
    const hiddenInputs = form.querySelectorAll('input[type="hidden"][name]');
    for (const inp of hiddenInputs) {
      const name = inp.getAttribute("name");
      if (!name || name === "FormData") continue;
      hiddenPairs.push([name, inp.value || ""]);
    }

    const tokenInput = form.querySelector('input[name="__RequestVerificationToken"]');
    const appTypeInput = form.querySelector('#ApplicationTypeId, input[name="ApplicationTypeId"]');
    const mssvInput = form.querySelector('#Mssv, input[name="Mssv"]');

    if (!tokenInput || !tokenInput.value) {
      return null;
    }

    return {
      actionUrl: form.getAttribute("action") || DEFAULT_ENDPOINTS.createPost,
      hiddenPairs,
      token: tokenInput.value,
      applicationTypeId: (appTypeInput && appTypeInput.value) || TRANSFER_APP_TYPE_ID,
      mssv: (mssvInput && mssvInput.value) || "",
      endpoints: resolveEndpointsFromDom(doc)
    };
  }

  async function fetchFreshFormContext() {
    const resp = await fetch(`${TRANSFER_CREATE_PATH}&_ts=${Date.now()}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        Accept: "text/html,application/xhtml+xml"
      }
    });

    if (resp.status === 401 || resp.status === 403) {
      throw new Error("Không lấy được token form (HTTP 401/403). Hãy F5 lại trang FAP.");
    }

    const html = await resp.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const parsed = extractFormContextFromDoc(doc) || extractFormContextFromDoc(document);
    if (parsed) return parsed;

    throw new Error(
      "Không đọc được form Xin chuyển lớp học (cổng đơn đóng hoặc chưa đăng nhập)."
    );
  }

  /**
   * The student's own classes for a term, from the attendance report pickers (see
   * Core.parseMyCoursesHtml). Throws when the report cannot be read.
   */
  async function fetchMyCourses(termId) {
    const url = `${DEFAULT_ENDPOINTS.myCoursesReport}?termId=${encodeURIComponent(termId)}&_ts=${Date.now()}`;
    const resp = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "text/html", "X-Requested-With": "XMLHttpRequest" }
    });
    if (!resp.ok) throw httpError(`HTTP ${resp.status} khi đọc báo cáo điểm danh`, resp.status);

    const parsed = Core.parseMyCoursesHtml(await resp.text());
    if (!parsed) {
      throw new Error("trang báo cáo điểm danh không có danh sách lớp (đã đổi giao diện hoặc hết phiên)");
    }
    return parsed;
  }

  /**
   * The real meetings of one of the student's classes, from the attendance report with
   * that class chosen (see Core.parseAttendanceSessionsHtml). Throws when unreadable.
   */
  async function fetchCourseMeetings(termId, courseId) {
    const query = new URLSearchParams({ termId, courseId, _ts: String(Date.now()) });
    const resp = await fetch(`${DEFAULT_ENDPOINTS.myCoursesReport}?${query}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "text/html", "X-Requested-With": "XMLHttpRequest" }
    });
    if (!resp.ok) throw httpError(`HTTP ${resp.status} khi đọc lịch điểm danh`, resp.status);
    const meetings = Core.parseAttendanceSessionsHtml(await resp.text());
    if (!meetings) throw new Error("trang điểm danh không có bảng buổi học (đã đổi giao diện hoặc hết phiên)");
    return meetings;
  }

  /**
   * The urlencoded body of a transfer request: every hidden field of the form as
   * FAP rendered it, then the student's roll number, reason and chosen class.
   */
  function buildTransferBody(formCtx, { mssv, reason, termId, subjectId, courseId }) {
    const body = new URLSearchParams();
    let hasAppType = false;
    let hasToken = false;

    for (const [name, val] of formCtx.hiddenPairs) {
      if (name === "ApplicationTypeId") {
        body.append("ApplicationTypeId", val || TRANSFER_APP_TYPE_ID);
        hasAppType = true;
      } else if (name === "__RequestVerificationToken") {
        body.append("__RequestVerificationToken", val);
        hasToken = true;
      } else {
        body.append(name, val);
      }
    }
    if (!hasAppType) {
      body.append("ApplicationTypeId", formCtx.applicationTypeId || TRANSFER_APP_TYPE_ID);
    }
    if (!hasToken) {
      body.append("__RequestVerificationToken", formCtx.token);
    }

    body.set("Mssv", mssv);
    body.set("Reason", reason);
    body.set("FormData", JSON.stringify({ termId, subjectId, courseId }));
    return body;
  }

  /** Sends the transfer request. Resolves to { status, url, redirected, html }. */
  async function postTransferApplication(formCtx, fields) {
    const resp = await fetch(formCtx.actionUrl || DEFAULT_ENDPOINTS.createPost, {
      method: "POST",
      credentials: "same-origin",
      redirect: "follow",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      },
      body: buildTransferBody(formCtx, fields).toString()
    });
    return { status: resp.status, url: resp.url, redirected: resp.redirected, html: await resp.text() };
  }

  /**
   * The student's classes in the week holding referenceDate (YYYY-MM-DD), see
   * Core.parseWeekTimetableHtml. Throws when the timetable cannot be read.
   */
  async function fetchWeekTimetable(referenceDate) {
    const url = `${DEFAULT_ENDPOINTS.weekTimetable}?referenceDate=${encodeURIComponent(referenceDate)}&_ts=${Date.now()}`;
    const resp = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "text/html", "X-Requested-With": "XMLHttpRequest" }
    });
    if (!resp.ok) throw httpError(`HTTP ${resp.status} khi đọc thời khóa biểu`, resp.status);
    const parsed = Core.parseWeekTimetableHtml(await resp.text());
    if (!parsed) throw new Error("trang thời khóa biểu không đọc được (đã đổi giao diện hoặc hết phiên)");
    return parsed;
  }

  /** The student's applications, see Core.parseApplicationsHtml. Throws when unreadable. */
  async function fetchApplications() {
    const resp = await fetch(`${DEFAULT_ENDPOINTS.applications}?_ts=${Date.now()}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "text/html" }
    });
    if (!resp.ok) throw httpError(`HTTP ${resp.status} khi đọc danh sách đơn`, resp.status);
    const apps = Core.parseApplicationsHtml(await resp.text());
    if (!apps) throw new Error("trang danh sách đơn không đọc được (đã đổi giao diện hoặc hết phiên)");
    return apps;
  }

  /**
   * One page of FAP's class list (see Core.parseClassListHtml), filtered by subject id
   * or by keyword. Throws when the page cannot be read or the session has ended.
   */
  async function fetchClassList({ termId, subjectId = "", keyword = "", pageIndex = 1, pageSize = 50 }) {
    const query = new URLSearchParams({
      termId,
      subjectId,
      keyword,
      pageSize: String(pageSize),
      pageIndex: String(pageIndex)
    });
    const resp = await fetch(`${DEFAULT_ENDPOINTS.classList}?${query}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "text/html" }
    });
    if (!resp.ok) throw httpError(`HTTP ${resp.status} khi đọc danh sách lớp môn`, resp.status);
    if (/\/(?:Account|Auth)\/Login/i.test(resp.url || "")) throw new Error("phiên đăng nhập FAP đã hết hạn");
    const rows = Core.parseClassListHtml(await resp.text());
    if (!rows) throw new Error("trang danh sách lớp môn không đọc được (đã đổi giao diện hoặc hết phiên)");
    return rows;
  }

  App.api = Object.freeze({
    fetchApplications,
    fetchClassList,
    fetchCourseMeetings,
    CROSS_CLASS_CHANGE_PATH,
    currentPage,
    fetchWeekTimetable,
    buildTransferBody,
    fetchMyCourses,
    postTransferApplication,
    TRANSFER_APP_TYPE_ID,
    fetchFreshFormContext,
    fetchJsonSameOrigin,
    resolveEndpointsFromDom
  });
})((globalThis.FapSwitcher = globalThis.FapSwitcher || {}));
