// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function (App) {
  "use strict";

  // Use cases that load from or send to FAP: scanning open classes, reading the student's
  // own classes, sending a transfer request, and the auto refresh.

  const Core = globalThis.FapSwitcherCore;
  const { fetchApplications, fetchClassList, fetchCourseMeetings, fetchFreshFormContext, fetchJsonSameOrigin, fetchMyCourses, fetchWeekTimetable, postTransferApplication, resolveEndpointsFromDom } = App.api;
  const { DEFAULT_REASON, STORAGE_KEYS, TIMETABLE_VERSION, changed, emit, myClasses, pushLog, reportResult, saveMyClass, setNotice, state, storageSet } = App.store;
  const { enrolledCourse, isMyClass, isSameCourse, latestRequest, sameText } = App.rules;

  const SUBJECT_ACCENTS = [
    "#2f7ed8",
    "#2a9d5c",
    "#d9730d",
    "#8a5cd6",
    "#c29a00",
    "#0d9aa5",
    "#b8459f"
  ];

  // A class FAP has not listed as open for this long is dropped from the cache.
  const KNOWN_COURSE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

  // Auto refresh: allowed intervals, and the longest wait after repeated failures.
  const AUTO_REFRESH_CHOICES = [0, 30, 60, 120];

  const AUTO_REFRESH_MAX_BACKOFF_SEC = 600;

  function pickDefaultTerm(terms) {
    const pageTermSelect = document.querySelector('select[data-field-name="termId"]');
    return Core.chooseDefaultTerm(terms, {
      pageValue: pageTermSelect ? pageTermSelect.value : "",
      savedValue: state.savedTermId
    });
  }

  function getSubjectAccent(index) {
    return SUBJECT_ACCENTS[index % SUBJECT_ACCENTS.length];
  }

  async function mapWithConcurrency(items, limit, workerFn) {
    const results = new Array(items.length);
    let cursor = 0;

    async function runner() {
      while (cursor < items.length) {
        const idx = cursor;
        cursor += 1;
        results[idx] = await workerFn(items[idx], idx);
      }
    }

    const runners = [];
    const count = Math.min(limit, items.length);
    for (let i = 0; i < count; i += 1) {
      runners.push(runner());
    }
    await Promise.all(runners);
    return results;
  }

  /**
   * Open classes of one subject, plus the ones seen open before that FAP no
   * longer lists (full, closed or the student's own class).
   */
  async function loadSubjectEntries(subj, endpoints, termLabel, subjKnown) {
    const url = `${endpoints.openCourses}?subjectId=${encodeURIComponent(subj.subjectId)}`;
    const rawCourses = await fetchJsonSameOrigin(url);
    const openList = (Array.isArray(rawCourses) ? rawCourses : []).filter((item) =>
      Core.isCourseOfTerm(item.label, termLabel)
    );

    const base = {
      subjectId: subj.subjectId,
      subjectCode: subj.subjectCode,
      subjectLabel: subj.subjectLabel,
      accent: subj.accent
    };
    const now = Date.now();
    const openIds = new Set();
    const entries = [];

    for (const course of openList) {
      const courseId = String(course.value || "");
      const fullLabel = String(course.label || "").trim();
      const classShortName = Core.extractShortClassName(fullLabel);
      const description = String(course.description || "");

      openIds.add(courseId);
      subjKnown[courseId] = { courseId, fullLabel, classShortName, description, lastSeenOpenAt: now };
      entries.push({
        ...base,
        uniqueKey: `${subj.subjectId}::${courseId}`,
        courseId,
        fullLabel,
        classShortName,
        description,
        sessions: Core.parseScheduleDescription(description),
        isFull: false
      });
    }

    for (const [courseId, cached] of Object.entries(subjKnown)) {
      if (openIds.has(courseId)) continue;
      entries.push({
        ...base,
        uniqueKey: `${subj.subjectId}::${courseId}`,
        courseId,
        fullLabel: cached.fullLabel,
        classShortName: cached.classShortName,
        description: cached.description || "",
        sessions: Core.parseScheduleDescription(cached.description || ""),
        isFull: true
      });
    }

    return entries;
  }

  /**
   * The classes FAP has the student in for a term, from the attendance report's
   * pickers. Resolves to null when that cannot be told (never throws): the panel
   * then falls back to guessing from the open-class list.
   */
  async function loadEnrollment(termId) {
    if (!termId) return null;
    try {
      const parsed = await fetchMyCourses(termId);
      // FAP falls back to another term when it does not know this one yet.
      if (parsed.selectedTermId !== termId) {
        noteEnrollmentProblem("");
        return null;
      }

      noteEnrollmentProblem("");
      return {
        courses: parsed.courses.filter((c) => !c.termId || c.termId === termId),
        checkedAt: Date.now()
      };
    } catch (err) {
      noteEnrollmentProblem(errorText(err));
      return null;
    }
  }

  /** Logs a problem once instead of on every auto refresh. */
  function noteEnrollmentProblem(text) {
    if (text && text !== state.enrollmentError) {
      pushLog("warning", `Không đọc được lớp bạn đang học từ FAP: ${text}. Trạng thái đơn chỉ là ước đoán.`);
    }
    state.enrollmentError = text;
  }

  // The timetable changes rarely: read it at most this often, up to this many weeks of the
  // term (its first weeks may still be empty).
  const TIMETABLE_TTL_MS = 6 * 60 * 60 * 1000;
  const TIMETABLE_MAX_WEEKS = 6;

  /** "SE1801 - Online" -> "SE1801" */
  function groupOf(text) {
    return String(text || "").split(" - ")[0].trim();
  }

  function isoDate(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  /** Which classes to look for: the ones FAP reports for the term, else every listed subject. */
  function timetableTargets() {
    const enrollment = state.enrollmentByTerm[state.selectedTermId];
    if (enrollment) {
      return enrollment.courses
        .filter((c) => c.subjectCode)
        .map((c) => ({ code: c.subjectCode.toUpperCase(), group: groupOf(c.group) }));
    }
    return state.subjects.map((s) => ({ code: s.subjectCode.toUpperCase(), group: "" }));
  }

  /**
   * Reads the student's real hours from the weekly timetable, from this week (or the
   * term's first week, see Core.planTimetableWeeks) going forward until every class of
   * the term is found. Only days inside the term count. A class's hours are taken from
   * the first week it meets. Never throws; keeps the cache on failure.
   */
  async function loadTimetable(termId, termLabel, isStale) {
    if (!termId) return;
    const targets = timetableTargets();
    if (targets.length === 0) return;
    // Reuse a recent read, unless FAP has since put the student in another class.
    const cached = state.timetableByTerm[termId];
    const stillRight =
      cached &&
      cached.v === TIMETABLE_VERSION &&
      Date.now() - cached.checkedAt < TIMETABLE_TTL_MS &&
      targets.every((t) => !t.group || !cached.byCode[t.code] || sameText(cached.byCode[t.code].group, t.group));
    if (stillRight) return;

    const found = {};
    const allFound = () => targets.every((t) => found[t.code]);
    try {
      const { mondays, range } = Core.planTimetableWeeks(termLabel, { maxWeeks: TIMETABLE_MAX_WEEKS });
      for (let week = 0; week < mondays.length && !allFound(); week += 1) {
        const parsed = await fetchWeekTimetable(isoDate(mondays[week]));
        if (isStale()) return;
        for (const s of parsed.sessions) {
          // A week across two terms also shows the other term's classes.
          const date = Core.sessionDate(mondays[week], s.day);
          if (range && date && (date < range.start || date > range.end)) continue;
          const code = s.code.toUpperCase();
          // Every class met is kept (it takes up hours); a known class must match its group.
          const target = targets.find((t) => t.code === code);
          if (target && target.group && !sameText(target.group, groupOf(s.group))) continue;
          if (found[code] && found[code].week !== week) continue;
          found[code] = found[code] || { group: groupOf(s.group), sessions: [], week };
          if (!found[code].sessions.some((x) => x.day === s.day && x.slot === s.slot)) {
            found[code].sessions.push({ day: s.day, slot: s.slot, time: s.time, room: s.room, lecturer: s.lecturer });
          }
        }
      }
      noteProblem("timetableError", "");
    } catch (err) {
      noteProblem("timetableError", `Không đọc được thời khóa biểu: ${errorText(err)}.`);
      if (Object.keys(found).length === 0) return;
    }

    const byCode = {};
    for (const [code, { group, sessions }] of Object.entries(found)) byCode[code] = { group, sessions };
    state.timetableByTerm[termId] = { byCode, checkedAt: Date.now(), v: TIMETABLE_VERSION };
    await storageSet({ [STORAGE_KEYS.timetableByTerm]: state.timetableByTerm });
  }

  // The dates of the student's classes change rarely: read at most this often, one
  // attendance page per class, at most this many classes.
  const CLASS_DATES_TTL_MS = 6 * 60 * 60 * 1000;
  const CLASS_DATES_MAX_COURSES = 12;

  /**
   * Reads the real meeting dates of the classes FAP has the student in, so classes of
   * another block are not taken for a clash. Classes read recently are skipped. Never throws.
   */
  async function loadClassDates(termId, isStale) {
    const enrollment = state.enrollmentByTerm[termId];
    if (!termId || !enrollment) return;
    const courses = enrollment.courses
      .filter((c) => c.courseId && c.subjectCode)
      .slice(0, CLASS_DATES_MAX_COURSES);
    const cached = state.classDatesByTerm[termId];
    const fresh = Boolean(cached) && Date.now() - cached.checkedAt < CLASS_DATES_TTL_MS;
    const byCode = {};
    const todo = [];
    for (const c of courses) {
      const code = c.subjectCode.toUpperCase();
      const known = fresh ? cached.byCode[code] : null;
      if (known && known.courseId === c.courseId) byCode[code] = known;
      else todo.push(c);
    }
    if (todo.length === 0 && fresh && Object.keys(byCode).length === Object.keys(cached.byCode).length) return;

    try {
      for (const c of todo) {
        const meetings = await fetchCourseMeetings(termId, c.courseId);
        if (isStale()) return;
        byCode[c.subjectCode.toUpperCase()] = { courseId: c.courseId, group: groupOf(c.group), meetings };
      }
      noteProblem("classDatesError", "");
    } catch (err) {
      noteProblem("classDatesError", `Không đọc được ngày học của các lớp: ${errorText(err)}. Lớp khác đợt có thể bị báo "có thể trùng".`);
    }
    state.classDatesByTerm[termId] = { byCode, checkedAt: fresh ? cached.checkedAt : Date.now() };
    await storageSet({ [STORAGE_KEYS.classDatesByTerm]: state.classDatesByTerm });
  }

  // FAP's application list is read at most this often, and requests are followed this long.
  const APPLICATIONS_TTL_MS = 2 * 60 * 1000;
  const SENT_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
  const SENT_KEEP_COUNT = 40;

  /** Remembers a request sent from here, to find it later on FAP's list. */
  async function recordSentTransfer(entry, reason) {
    const sent = {
      termId: state.selectedTermId,
      subjectId: entry.subjectId,
      subjectCode: entry.subjectCode,
      classShortName: entry.classShortName,
      courseId: entry.courseId,
      reason,
      at: Date.now(),
      verdict: "",
      status: "",
      result: "",
      note: "",
      matched: false
    };
    const cutoff = Date.now() - SENT_KEEP_MS;
    state.sentTransfers = [sent, ...state.sentTransfers.filter((s) => s.at > cutoff)].slice(0, SENT_KEEP_COUNT);
    state.applications = null; // read the list again on the next load
    await storageSet({ [STORAGE_KEYS.sentTransfers]: state.sentTransfers });
  }

  /**
   * Reads FAP's application list and updates the requests sent from here. Background
   * refreshes only read it while a request still waits for an answer. Never throws.
   */
  async function loadApplications({ background }) {
    const waiting = state.sentTransfers.some((s) => s.verdict === "" || s.verdict === "pending" || s.verdict === "unknown");
    if (background && !waiting) return;
    if (state.applications && Date.now() - state.applications.checkedAt < APPLICATIONS_TTL_MS) return;
    let rows;
    try {
      rows = await fetchApplications();
      noteProblem("applicationsError", "");
    } catch (err) {
      noteProblem("applicationsError", `Không đọc được danh sách đơn: ${errorText(err)}.`);
      return;
    }
    state.applications = { rows, checkedAt: Date.now() };

    const answered = [];
    for (const [sent, row] of Core.matchSentApplications(state.sentTransfers, rows)) {
      const before = sent.verdict;
      Object.assign(sent, {
        verdict: row.verdict,
        status: row.status,
        result: row.result,
        note: row.processorNote || row.resultNote,
        matched: true
      });
      const final = row.verdict === "approved" || row.verdict === "rejected";
      if (final && before !== row.verdict) answered.push(sent);
    }
    await storageSet({ [STORAGE_KEYS.sentTransfers]: state.sentTransfers });
    for (const sent of answered) {
      pushLog(sent.verdict === "approved" ? "success" : "warning", requestSummary(sent));
    }
    if (answered.length > 0) emit("requestsAnswered", answered);
  }

  /** "Đơn chuyển PRN212 sang SE1801 bị từ chối: Lớp đã đủ sĩ số." */
  function requestSummary(sent) {
    const move = `Đơn chuyển ${sent.subjectCode} sang ${sent.classShortName}`;
    if (sent.verdict === "approved") return `${move} đã được duyệt.`;
    if (sent.verdict === "rejected") return `${move} bị từ chối${sent.note ? `: ${sent.note}` : ""}.`;
    return `${move}: ${[sent.status, sent.result].filter(Boolean).join(", ") || "chưa thấy trên FAP"}.`;
  }

  // Student counts: read again at most this often, and never more pages than this.
  const CLASS_LIST_TTL_MS = 2 * 60 * 1000;
  const CLASS_LIST_PAGE_SIZE = 50;
  const CLASS_LIST_MAX_PAGES = 5;
  // FAP may not filter the list by the transfer form's subject ids. Once seen, search
  // by subject code instead.
  let classListBy = "subjectId";

  /** Rows of one subject's classes in a term, over several pages. */
  async function readClassList(termId, subj) {
    const fits = (row) => !row.subjectText || Core.mentionsSubject(row.subjectText, subj.subjectCode);
    const readPages = async (filter) => {
      const rows = [];
      const seen = new Set();
      for (let pageIndex = 1; pageIndex <= CLASS_LIST_MAX_PAGES; pageIndex += 1) {
        const page = await fetchClassList({ termId, ...filter, pageIndex, pageSize: CLASS_LIST_PAGE_SIZE });
        const fresh = page.filter((row) => {
          const key = row.courseId || `${row.subjectText}|${row.className}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        // Other subjects came back: the filter was ignored. Do not page through the school.
        if (filter.subjectId && fresh.some((row) => !fits(row))) return null;
        rows.push(...fresh);
        if (page.length < CLASS_LIST_PAGE_SIZE || fresh.length === 0) break;
      }
      return rows.filter(fits);
    };

    if (classListBy === "subjectId") {
      const rows = await readPages({ subjectId: subj.subjectId });
      if (rows && rows.length > 0) return rows;
    }
    const rows = await readPages({ keyword: subj.subjectCode });
    if (rows.length > 0) classListBy = "keyword";
    return rows;
  }

  /**
   * Reads the student counts of the subject on screen, unless read recently or being read.
   * Drawing the panel calls this; it does nothing most of the time.
   */
  function ensureClassList(subj) {
    const termId = state.selectedTermId;
    if (!termId || !subj) return;
    const key = `${termId}|${subj.subjectId}`;
    const list = state.classLists[key];
    if (list && (list.loading || Date.now() - list.at < CLASS_LIST_TTL_MS)) return;

    // Counts already on screen stay while new ones load.
    const next = { rows: list ? list.rows : null, at: Date.now(), loading: true, error: "" };
    state.classLists[key] = next;
    readClassList(termId, subj)
      .then(
        (rows) => {
          next.rows = rows;
        },
        (err) => {
          next.error = errorText(err);
          if (!list || list.error !== next.error) {
            pushLog("warning", `Không lấy được sĩ số ${subj.subjectCode}: ${next.error}.`);
          }
        }
      )
      .finally(() => {
        next.loading = false;
        next.at = Date.now();
        changed();
      });
  }

  /** Logs a problem once instead of on every auto refresh. */
  function noteProblem(key, text) {
    if (text && text !== state[key]) pushLog("warning", text);
    state[key] = text;
  }

  function sameSessions(a, b) {
    return JSON.stringify(a || []) === JSON.stringify(b || []);
  }

  /**
   * Brings the saved week in line with FAP. The attendance report says which class
   * the student is in; the timetable gives its real hours (and the class, when the
   * report could not be read).
   * - a transfer FAP now shows as done becomes the confirmed class;
   * - a subject with nothing saved, or saved from FAP earlier, gets FAP's class and hours;
   * - hours the student set by hand are left alone.
   * Resolves to the ids of subjects whose class changed, so seat alerts can skip them.
   */
  async function syncMyClassesWithFap() {
    const mine = myClasses();
    const timetable = state.timetableByTerm[state.selectedTermId];
    const moved = new Set();

    for (const subj of state.subjects) {
      const course = enrolledCourse(subj.subjectCode);
      const fromTimetable = timetable ? timetable.byCode[subj.subjectCode.toUpperCase()] : null;
      // The report decides when it could be read; the timetable fills in when it could not.
      const fapClass = course
        ? { courseId: course.courseId, group: groupOf(course.group) }
        : course === undefined && fromTimetable
          ? { courseId: null, group: fromTimetable.group }
          : null;
      if (!fapClass || !fapClass.group) continue;

      const saved = mine[subj.subjectId];
      const savedMatches = Boolean(saved) && isSameCourse(fapClass, saved.courseId, saved.label);
      const realHours =
        fromTimetable && sameText(fromTimetable.group, fapClass.group) ? fromTimetable.sessions : null;

      const request = latestRequest(subj.subjectId);
      const rejected =
        saved && saved.source === "transfer" && request && request.verdict === "rejected" &&
        sameText(request.classShortName, saved.label);
      if (saved && saved.source === "transfer" && !rejected) {
        if (!savedMatches) continue; // still waiting for FAP
        await saveMyClass(subj.subjectId, { ...saved, sessions: realHours || saved.sessions, source: "fap" });
        moved.add(subj.subjectId);
        reportResult("success", `FAP đã xếp bạn vào lớp ${saved.label} môn ${subj.subjectCode}.`, "");
        continue;
      }
      if (saved && saved.source !== "fap" && !rejected) continue;

      const known =
        realHours ||
        (state.courseEntries.find(
          (e) =>
            e.subjectId === subj.subjectId &&
            e.sessions.length > 0 &&
            isSameCourse(fapClass, e.courseId, e.classShortName)
        ) || {}).sessions;
      if (!known) {
        // A class saved from FAP earlier that FAP no longer reports is wrong now.
        if (saved && !savedMatches) await saveMyClass(subj.subjectId, null);
        continue;
      }

      const next = {
        code: subj.subjectCode,
        label: fapClass.group,
        courseId: fapClass.courseId || (saved && savedMatches ? saved.courseId : null),
        sessions: known,
        source: "fap"
      };
      if (saved && savedMatches && sameSessions(saved.sessions, next.sessions) && saved.label === next.label) continue;
      if (saved && !savedMatches) moved.add(subj.subjectId);
      await saveMyClass(subj.subjectId, next);
    }
    return moved;
  }

  /**
   * A newer scan replaces a running one, so a term change or a finished transfer
   * never ends up showing the older scan's data. Background refreshes just skip.
   *
   * Resolves to "ok", "partial" (some subjects failed), "error" or "skipped".
   */
  async function scanAllTransferableClasses({ background = false } = {}) {
    if (background && state.isScanning) return "skipped";
    if (!background) state.classLists = {};
    state.scanSeq += 1;
    const seq = state.scanSeq;
    const isStale = () => seq !== state.scanSeq;
    state.isScanning = true;
    changed();

    try {
      let endpoints = resolveEndpointsFromDom(document);

      const liveMssvEl = document.getElementById("Mssv");
      if (liveMssvEl && liveMssvEl.value) {
        state.mssv = liveMssvEl.value.trim();
      } else if (!state.mssv) {
        try {
          const ctx = await fetchFreshFormContext();
          if (ctx.mssv) state.mssv = ctx.mssv;
          endpoints = ctx.endpoints || endpoints;
        } catch (_ignore) {
          // Handled below if API calls fail.
        }
      }

      const rawTerms = await fetchJsonSameOrigin(endpoints.terms);
      if (isStale()) return "skipped";
      const terms = Array.isArray(rawTerms) ? rawTerms : [];
      state.terms = terms;

      if (!state.selectedTermId || !terms.some((t) => String(t.value) === state.selectedTermId)) {
        const chosen = pickDefaultTerm(terms);
        state.selectedTermId = chosen ? String(chosen.value) : "";
        state.selectedTermLabel = chosen ? String(chosen.label || "") : "";
      } else {
        const currentTerm = terms.find((t) => String(t.value) === state.selectedTermId);
        state.selectedTermLabel = currentTerm ? String(currentTerm.label || "") : "";
      }

      const termId = state.selectedTermId;
      const termLabel = state.selectedTermLabel;

      const rawSubjects = await fetchJsonSameOrigin(endpoints.subjects);
      if (isStale()) return "skipped";
      const subjectsList = (Array.isArray(rawSubjects) ? rawSubjects : []).map((s, idx) => {
        const subjectLabel = String(s.label || "").trim();
        return {
          subjectId: String(s.value || ""),
          subjectLabel,
          subjectCode: Core.extractSubjectCode(subjectLabel),
          accent: getSubjectAccent(idx)
        };
      });

      state.subjects = subjectsList;
      if (!subjectsList.some((s) => s.subjectId === state.activeSubjectId)) {
        state.activeSubjectId = subjectsList.length > 0 ? subjectsList[0].subjectId : "";
      }

      Core.pruneKnownCourses(state.knownCoursesByTerm, Date.now(), KNOWN_COURSE_TTL_MS);
      const termCacheKey = termId || "DEFAULT_TERM";
      const termKnownMap = state.knownCoursesByTerm[termCacheKey] || {};
      state.knownCoursesByTerm[termCacheKey] = termKnownMap;

      // Runs alongside the class lists; never fails the scan.
      const enrollmentPromise = loadEnrollment(termId);
      const applicationsPromise = loadApplications({ background });

      // One subject failing must not throw away the others.
      const results = await mapWithConcurrency(subjectsList, 3, async (subj) => {
        termKnownMap[subj.subjectId] = termKnownMap[subj.subjectId] || {};
        try {
          const entries = await loadSubjectEntries(subj, endpoints, termLabel, termKnownMap[subj.subjectId]);
          return { subj, entries, error: null };
        } catch (err) {
          return { subj, entries: null, error: err };
        }
      });

      await storageSet({ [STORAGE_KEYS.knownCoursesByTerm]: state.knownCoursesByTerm });
      if (isStale()) return "skipped";

      const failed = results.filter((r) => r.error);
      if (failed.length > 0 && failed.length === results.length) {
        throw failed[0].error;
      }

      // What the last scan of this term showed, to tell which classes just opened.
      const previousEntries =
        state.lastScanTime && state.lastScanTermId === termId ? state.courseEntries : null;

      // Failed subjects keep what the previous scan showed (same term only).
      const allEntries = results.flatMap((r) =>
        r.error ? state.courseEntries.filter((e) => e.subjectId === r.subj.subjectId) : r.entries
      );
      state.courseEntries = allEntries;
      state.lastScanTime = new Date();
      state.scanError = "";
      state.scanWarning = "";

      const enrollment = await enrollmentPromise;
      if (isStale()) return "skipped";
      if (enrollment) {
        state.enrollmentByTerm[termId] = enrollment;
      } else {
        delete state.enrollmentByTerm[termId];
      }
      await applicationsPromise;
      if (isStale()) return "skipped";
      await loadTimetable(termId, termLabel, isStale);
      if (isStale()) return "skipped";
      await loadClassDates(termId, isStale);
      if (isStale()) return "skipped";
      const moved = await syncMyClassesWithFap();

      if (previousEntries) {
        const skip = new Set([...moved, ...failed.map((r) => r.subj.subjectId)]);
        const openings = Core.findOpenings(previousEntries, allEntries, skip).filter((e) => !isMyClass(e));
        if (openings.length > 0) {
          pushLog("success", `Vừa có chỗ: ${openings.map((e) => `${e.subjectCode} ${e.classShortName}`).join(", ")}.`);
          emit("openings", openings);
        }
      }
      state.lastScanTermId = termId;

      const openCount = allEntries.filter((e) => !e.isFull).length;
      pushLog(
        "info",
        `Tải xong ${subjectsList.length - failed.length}/${subjectsList.length} môn (${
          termLabel || "chưa rõ học kỳ"
        }): ${openCount} lớp còn chỗ, ${allEntries.length - openCount} lớp đầy hoặc đã đóng.`
      );

      if (failed.length > 0) {
        const codes = failed.map((r) => r.subj.subjectCode).join(", ");
        state.scanWarning = `Không tải được ${codes}: ${errorText(failed[0].error)}. Đang hiện dữ liệu của lần tải trước.`;
        pushLog("warning", state.scanWarning);
        return "partial";
      }
      return "ok";
    } catch (err) {
      if (isStale()) return "skipped";
      state.scanError = errorText(err);
      pushLog("error", `Không tải được lớp: ${state.scanError}`);
      return "error";
    } finally {
      if (!isStale()) {
        state.isScanning = false;
        changed();
      }
    }
  }

  function errorText(err) {
    return err && err.message ? err.message : String(err);
  }

  async function submitTransfer(entry) {
    if (state.isSubmitting) return;

    const move = `${entry.subjectCode} sang ${entry.classShortName}`;
    const reason = (state.reasonText || "").trim() || DEFAULT_REASON;
    if (!state.selectedTermId) {
      setNotice("error", "Chưa chọn học kỳ.", "Bấm Tải lại rồi thử lại.");
      changed();
      return;
    }

    state.isSubmitting = true;
    state.submittingCourseKey = entry.uniqueKey;
    state.confirmKey = null;
    state.notice = null;
    changed();

    let posted = false;
    try {
      const endpoints = resolveEndpointsFromDom(document);
      const checkUrl = `${endpoints.openCourses}?subjectId=${encodeURIComponent(entry.subjectId)}`;
      const liveOpenCourses = await fetchJsonSameOrigin(checkUrl);
      const liveList = Array.isArray(liveOpenCourses) ? liveOpenCourses : [];

      // The full label carries the term, so a class with the same short name in
      // another term is never sent by mistake.
      const matchedOpen =
        liveList.find((c) => String(c.value) === String(entry.courseId)) ||
        liveList.find((c) => String(c.label || "").trim() === entry.fullLabel);

      if (!matchedOpen) {
        markEntryFullInState(entry.subjectId, entry.courseId);
        reportResult("error", `Không chuyển được ${move}: FAP không còn liệt kê lớp này (đã đầy hoặc bị đóng).`, "Đơn chưa được gửi.");
        return;
      }

      const activeCourseId = String(matchedOpen.value);

      // The request list before posting, to see afterwards whether FAP saved the request.
      const [formCtx, appsBefore] = await Promise.all([
        fetchFreshFormContext(),
        fetchApplications().catch(() => null)
      ]);
      if (formCtx.mssv) state.mssv = formCtx.mssv;
      const mssv = formCtx.mssv || state.mssv;
      if (!mssv) {
        throw new Error("Không đọc được MSSV từ trang FAP.");
      }

      // From here on a failure may come after FAP got the request.
      posted = true;
      const sentAt = Date.now();
      const postResp = await postTransferApplication(formCtx, {
        mssv,
        reason,
        termId: state.selectedTermId,
        subjectId: entry.subjectId,
        courseId: activeCourseId
      });

      // Back on the form proves nothing either way: FAP returns there after saving too.
      let courseStillOpenAfter = undefined;
      let applicationRecorded = undefined;
      let postPathname = "";
      try {
        postPathname = new URL(postResp.url, window.location.origin).pathname.toLowerCase();
      } catch (_ignore) {
        postPathname = "";
      }
      if (postPathname.includes("/application/create")) {
        const [afterCourses, appsAfter] = await Promise.all([
          fetchJsonSameOrigin(checkUrl).catch(() => null),
          fetchApplications().catch(() => null)
        ]);
        if (Array.isArray(afterCourses)) {
          courseStillOpenAfter = afterCourses.some((c) => String(c.value) === activeCourseId);
        }
        applicationRecorded = Core.applicationAdded(appsBefore, appsAfter, { at: sentAt, reason });
      }

      const verdict = Core.analyzeSubmitResponse({
        status: postResp.status,
        url: postResp.url,
        redirected: postResp.redirected,
        htmlText: postResp.html,
        courseStillOpenAfter,
        applicationRecorded
      });

      if (verdict.ok || verdict.reasonType === "UNCONFIRMED") {
        await recordSentTransfer(entry, reason);
      }
      if (verdict.ok) {
        await saveMyClass(entry.subjectId, {
          code: entry.subjectCode,
          label: entry.classShortName,
          courseId: activeCourseId,
          sessions: entry.sessions,
          source: "transfer"
        });
        state.selectedKey = null;
        reportResult("success", `Đã gửi đơn chuyển ${move}.`, verdict.message);
        scanAllTransferableClasses();
        return;
      }

      if (verdict.reasonType === "UNCONFIRMED") {
        reportResult("warning", `Chưa rõ FAP đã nhận đơn chuyển ${move} hay chưa.`, verdict.message);
        return;
      }
      if (verdict.reasonType === "CLASS_FULL") {
        markEntryFullInState(entry.subjectId, activeCourseId);
      }
      reportResult("error", `Không chuyển được ${move}.`, verdict.message);
    } catch (err) {
      const detail = err && err.message ? err.message : String(err);
      if (posted) {
        reportResult(
          "warning",
          `Chưa rõ FAP đã nhận đơn chuyển ${move} hay chưa.`,
          `Mở mục Xem đơn trên FAP để kiểm tra trước khi gửi lại. (${detail})`
        );
      } else {
        reportResult("error", `Không chuyển được ${move}.`, `Đơn chưa được gửi. ${detail}`);
      }
    } finally {
      state.isSubmitting = false;
      state.submittingCourseKey = null;
      changed();
    }
  }

  function markEntryFullInState(subjectId, courseId) {
    for (const item of state.courseEntries) {
      if (item.subjectId === subjectId && String(item.courseId) === String(courseId)) {
        item.isFull = true;
      }
    }
  }

  /** Sets the auto refresh interval (0 = off) and remembers it for next time. */
  function setAutoRefresh(seconds, { remember = true } = {}) {
    state.autoRefreshSec = AUTO_REFRESH_CHOICES.includes(seconds) ? seconds : 0;
    state.autoRefreshFailures = 0;
    scheduleAutoRefresh();
    if (remember) storageSet({ [STORAGE_KEYS.autoRefreshSec]: state.autoRefreshSec });
  }

  /** Doubles the wait after each failed refresh so a blocked or busy FAP is not hammered. */
  function nextAutoRefreshDelaySec() {
    const delay = state.autoRefreshSec * 2 ** state.autoRefreshFailures;
    return Math.min(delay, Math.max(AUTO_REFRESH_MAX_BACKOFF_SEC, state.autoRefreshSec));
  }

  function scheduleAutoRefresh() {
    clearTimeout(state.autoRefreshTimer);
    state.autoRefreshTimer = null;
    if (state.autoRefreshSec <= 0) return;
    state.autoRefreshTimer = setTimeout(runAutoRefresh, nextAutoRefreshDelaySec() * 1000);
  }

  async function runAutoRefresh() {
    clearTimeout(state.autoRefreshTimer);
    state.autoRefreshTimer = null;
    // With seat alerts on, keep checking in the background (that is when an alert helps);
    // otherwise only while the panel is open and visible. Never while the student is busy in it.
    const watching = state.alertOpenings ? Boolean(state.lastScanTime) : state.isOpen && !document.hidden;
    if (!watching || state.isSubmitting || state.draft) {
      scheduleAutoRefresh();
      return;
    }

    const result = await scanAllTransferableClasses({ background: true });
    if (result === "ok") {
      state.autoRefreshFailures = 0;
    } else if (result === "error" || result === "partial") {
      state.autoRefreshFailures = Math.min(state.autoRefreshFailures + 1, 10);
    }
    // setAutoRefresh may have run meanwhile and already scheduled (or stopped) it.
    if (state.autoRefreshSec > 0 && !state.autoRefreshTimer) scheduleAutoRefresh();
    if (state.isOpen) changed();
  }

  /** Coming back to the tab catches up at once instead of waiting a full interval. */
  function watchVisibility() {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden || state.autoRefreshSec <= 0 || !state.isOpen || state.isScanning) return;
      const ageSec = state.lastScanTime ? (Date.now() - state.lastScanTime.getTime()) / 1000 : Infinity;
      if (ageSec >= nextAutoRefreshDelaySec()) runAutoRefresh();
    });
  }

  App.scanner = Object.freeze({
    watchVisibility,
    AUTO_REFRESH_CHOICES,
    ensureClassList,
    requestSummary,
    nextAutoRefreshDelaySec,
    scanAllTransferableClasses,
    setAutoRefresh,
    submitTransfer
  });
})((globalThis.FapSwitcher = globalThis.FapSwitcher || {}));
