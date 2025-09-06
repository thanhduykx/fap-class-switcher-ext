// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function (App) {
  "use strict";

  // Shared state, chrome.storage, the log and notices, and events.
  // Other modules change state, then call changed(); the panel redraws on it.
  // Other events (emit/on): "openings" with the classes that just got a free seat.

  const DEFAULT_REASON =
    "Em xin chuyển lớp để sắp xếp lịch học tập trung, thuận tiện cho kế hoạch học tập cá nhân.";

  // Pseudo subject for hours the student keeps free (work, subjects FAP does not list).
  const BUSY_ID = "__busy__";

  const BUSY_CODE = "Bận";

  const STORAGE_KEYS = {
    reason: "fap_switcher_reason",
    confirmBeforeSubmit: "fap_switcher_confirm",
    showFullHistory: "fap_switcher_show_full",
    knownCoursesByTerm: "fap_switcher_known_courses_v1",
    myClassesByTerm: "fap_switcher_my_classes_v1",
    timetableByTerm: "fap_switcher_timetable_v1",
    classDatesByTerm: "fap_switcher_class_dates_v1",
    alertOpenings: "fap_switcher_alert_openings",
    autoRefreshSec: "fap_switcher_auto_refresh_sec",
    lastTerm: "fap_switcher_last_term",
    sentTransfers: "fap_switcher_sent_transfers_v1",
    desktopNotify: "fap_switcher_desktop_notify",
    embedOnForm: "fap_switcher_embed_on_form"
  };

  // A term picked longer ago than this is probably over: let the usual choice decide again.
  const LAST_TERM_TTL_MS = 120 * 24 * 60 * 60 * 1000;

  // Rule the saved timetable reads were made with. Before version 2 a term that had not
  // started yet was read from this week, so it held the previous term's classes.
  const TIMETABLE_VERSION = 2;

  const state = {
    isOpen: false,
    isScanning: false,
    scanSeq: 0,
    isSubmitting: false,
    submittingCourseKey: null,
    terms: [],
    selectedTermId: "",
    selectedTermLabel: "",
    subjects: [],
    activeSubjectId: "",
    courseEntries: [],
    lastScanTime: null,
    scanError: "",
    // Some subjects failed in the last scan; the rest loaded fine.
    scanWarning: "",
    reasonText: DEFAULT_REASON,
    confirmBeforeSubmit: true,
    knownCoursesByTerm: {},
    // termId -> subjectId -> { code, label, courseId, sessions, source }
    myClassesByTerm: {},
    // termId -> { courses: [{ courseId, subjectCode, group, label }], checkedAt }: the classes
    // FAP says the student is in. Missing means unknown (report unreachable or term not listed).
    enrollmentByTerm: {},
    enrollmentError: "",
    // termId -> { byCode: { CODE: { group, sessions } }, checkedAt }: the student's real hours,
    // read from the weekly timetable. Saved, refreshed every few hours.
    timetableByTerm: {},
    timetableError: "",
    // termId -> { byCode: { CODE: { courseId, group, meetings: [{ date, day, time, room }] } },
    // checkedAt }: the real dates of the student's classes, from the attendance report.
    classDatesByTerm: {},
    classDatesError: "",
    // Term of the last successful scan, so seat alerts only compare like with like.
    lastScanTermId: "",
    // Flash the tab and beep when a class gets a free seat.
    alertOpenings: true,
    // Also show a desktop notification (seat openings, answered requests) when the tab is not in view.
    desktopNotify: true,
    // Show the panel inside FAP's own transfer page, above its form.
    embedOnForm: true,
    // Subject code to show once the panel has loaded (from a timetable button).
    focusSubjectCode: "",
    autoRefreshSec: 0,
    // The term the student picked last time, if recent: { termId, at }.
    savedTermId: "",
    // Transfer requests sent from here, newest first: { termId, subjectId, subjectCode,
    // classShortName, courseId, reason, at, verdict, status, result, note, matched }.
    // verdict is "" until the request is found on FAP's /Application list.
    sentTransfers: [],
    // Last read of FAP's list: { rows, checkedAt }.
    applications: null,
    // "termId|subjectId" -> { rows, at, loading, error }: FAP's /StudentClasses rows of one
    // subject, for student counts. Kept in memory only, read for the subject on screen.
    classLists: {},
    applicationsError: "",
    autoRefreshTimer: null,
    autoRefreshFailures: 0,
    notice: null,
    logs: [],
    mssv: "",
    filters: {
      period: "all",
      daysOff: new Set(),
      hideClash: false,
      hideFull: false,
      query: "",
      cell: null
    },
    selectedKey: null,
    hoverKey: null,
    confirmKey: null,
    // Set while the student marks their current hours: { id, code, label, cells }
    draft: null,
    // The several-subject suggestions view: { subjectIds: Set, result, signature } when open.
    planner: null
  };

  function myClasses() {
    return state.myClassesByTerm[state.selectedTermId] || {};
  }

  function saveMyClass(id, value) {
    const term = { ...myClasses() };
    if (value) {
      term[id] = value;
    } else {
      delete term[id];
    }
    state.myClassesByTerm[state.selectedTermId] = term;
    return storageSet({ [STORAGE_KEYS.myClassesByTerm]: state.myClassesByTerm });
  }

  function pushLog(level, text) {
    const ts = new Date().toLocaleTimeString("vi-VN", { hour12: false });
    state.logs.unshift({ ts, level, text });
    if (state.logs.length > 40) {
      state.logs.length = 40;
    }
  }

  function storageGet(keys) {
    return new Promise((resolve) => {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get(keys, (res) => resolve(res || {}));
      } else {
        resolve({});
      }
    });
  }

  function storageSet(obj) {
    return new Promise((resolve) => {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set(obj, () => resolve());
      } else {
        resolve();
      }
    });
  }

  function reportResult(type, title, detail) {
    setNotice(type, title, detail);
    pushLog(type, `${title} ${detail}`.trim());
  }

  function setNotice(type, title, detail) {
    state.notice = { type, title, detail };
  }

  const listeners = new Map();

  /** Registers a callback for an event; returns an unsubscribe function. */
  function on(type, listener) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(listener);
    return () => listeners.get(type).delete(listener);
  }

  /** Runs the listeners of an event. One failing listener does not stop the others. */
  function emit(type, payload) {
    for (const listener of listeners.get(type) || []) {
      try {
        listener(payload);
      } catch (err) {
        console.error(`[FAP Switcher] ${type} listener failed`, err);
      }
    }
  }

  /** Registers a callback run after any change to state. */
  function subscribe(listener) {
    return on("change", listener);
  }

  /** Tells the listeners (the panel) that state changed. */
  function changed() {
    emit("change");
  }

  /** Reads settings and saved data from chrome.storage into state. */
  async function loadSaved() {
    const saved = await storageGet(Object.values(STORAGE_KEYS));

    if (typeof saved[STORAGE_KEYS.reason] === "string" && saved[STORAGE_KEYS.reason].trim()) {
      state.reasonText = saved[STORAGE_KEYS.reason];
    }
    if (typeof saved[STORAGE_KEYS.confirmBeforeSubmit] === "boolean") {
      state.confirmBeforeSubmit = saved[STORAGE_KEYS.confirmBeforeSubmit];
    }
    if (typeof saved[STORAGE_KEYS.showFullHistory] === "boolean") {
      state.filters.hideFull = !saved[STORAGE_KEYS.showFullHistory];
    }
    if (typeof saved[STORAGE_KEYS.alertOpenings] === "boolean") {
      state.alertOpenings = saved[STORAGE_KEYS.alertOpenings];
    }
    if (typeof saved[STORAGE_KEYS.desktopNotify] === "boolean") {
      state.desktopNotify = saved[STORAGE_KEYS.desktopNotify];
    }
    if (typeof saved[STORAGE_KEYS.embedOnForm] === "boolean") {
      state.embedOnForm = saved[STORAGE_KEYS.embedOnForm];
    }
    if (Number.isFinite(saved[STORAGE_KEYS.autoRefreshSec])) {
      state.autoRefreshSec = saved[STORAGE_KEYS.autoRefreshSec];
    }
    if (Array.isArray(saved[STORAGE_KEYS.sentTransfers])) {
      state.sentTransfers = saved[STORAGE_KEYS.sentTransfers].filter((s) => s && typeof s.at === "number");
    }
    const lastTerm = saved[STORAGE_KEYS.lastTerm];
    if (lastTerm && typeof lastTerm.termId === "string" && Date.now() - Number(lastTerm.at) < LAST_TERM_TTL_MS) {
      state.savedTermId = lastTerm.termId;
    }
    for (const key of ["knownCoursesByTerm", "myClassesByTerm", "timetableByTerm", "classDatesByTerm"]) {
      const value = saved[STORAGE_KEYS[key]];
      if (value && typeof value === "object") state[key] = value;
    }
    dropOldTimetables();
  }

  /**
   * Forgets timetable reads made under an older rule, with the classes taken from them
   * (source "fap"): the next scan reads both again. Classes set by hand or by a transfer stay.
   */
  function dropOldTimetables() {
    for (const [termId, timetable] of Object.entries(state.timetableByTerm)) {
      if (timetable && timetable.v === TIMETABLE_VERSION) continue;
      delete state.timetableByTerm[termId];
      const term = state.myClassesByTerm[termId];
      if (!term || typeof term !== "object") continue;
      for (const [id, mine] of Object.entries(term)) {
        if (mine && mine.source === "fap") delete term[id];
      }
    }
  }

  App.store = Object.freeze({
    changed,
    emit,
    on,
    loadSaved,
    subscribe,
    BUSY_CODE,
    BUSY_ID,
    DEFAULT_REASON,
    STORAGE_KEYS,
    TIMETABLE_VERSION,
    myClasses,
    pushLog,
    reportResult,
    saveMyClass,
    setNotice,
    state,
    storageSet
  });
})((globalThis.FapSwitcher = globalThis.FapSwitcher || {}));
