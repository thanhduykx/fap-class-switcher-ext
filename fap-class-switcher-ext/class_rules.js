// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function (App) {
  "use strict";

  // Rules about the student's classes: which class is theirs, which request is pending,
  // what their week looks like. Reads state, never writes it.

  const Core = globalThis.FapSwitcherCore;
  const Planner = globalThis.FapSwitcherPlanner;
  const { BUSY_ID, myClasses, state } = App.store;

  function sameText(a, b) {
    return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  }

  /** The class FAP has the student in for a subject: object, null (none), or undefined (unknown). */
  function enrolledCourse(subjectCode) {
    const enrollment = state.enrollmentByTerm[state.selectedTermId];
    if (!enrollment) return undefined;
    return enrollment.courses.find((c) => sameText(c.subjectCode, subjectCode)) || null;
  }

  /** The report and the open-class list may not share ids, so the class name also counts. */
  function isSameCourse(course, courseId, className) {
    return (Boolean(courseId) && course.courseId === courseId) || sameText(course.group, className);
  }

  function isEnrolledIn(entry) {
    const course = enrolledCourse(entry.subjectCode);
    return Boolean(course) && isSameCourse(course, entry.courseId, entry.classShortName);
  }

  function activeSubject() {
    return state.subjects.find((s) => s.subjectId === state.activeSubjectId) || null;
  }

  /** Everything in the student's week except one subject, as flat sessions. */
  function weekSessions(exceptId) {
    const out = [];
    for (const [id, mine] of Object.entries(myClasses())) {
      if (id === exceptId) continue;
      // Hours the student ticked by hand only carry a day and a slot.
      const ticked = mine.source === "manual" && !mine.courseId;
      for (const s of Core.withMeetingDates(mine.sessions, meetingsOf(mine.code, mine.label))) {
        const time = ticked ? usualTime(id, s) : s.time;
        out.push({ ...s, time, id, code: mine.code, label: mine.label, isClass: id !== BUSY_ID });
      }
    }
    // Classes of subjects FAP does not offer a transfer for still take up hours.
    const timetable = state.timetableByTerm[state.selectedTermId];
    if (timetable) {
      const listed = new Set(state.subjects.map((s) => s.subjectCode.toUpperCase()));
      for (const [code, { group, sessions }] of Object.entries(timetable.byCode)) {
        if (listed.has(code)) continue;
        for (const s of Core.withMeetingDates(sessions, meetingsOf(code, group))) {
          out.push({ ...s, id: `timetable:${code}`, code, label: group, isClass: true });
        }
      }
    }
    return out;
  }

  /**
   * The real meetings of the class FAP has the student in for this subject, when read
   * and when it is the class named (a class asked for but not granted has other dates).
   */
  function meetingsOf(code, group) {
    const read = state.classDatesByTerm[state.selectedTermId];
    const known = read && read.byCode ? read.byCode[String(code || "").toUpperCase()] : null;
    return known && (!group || sameText(known.group, group)) ? known.meetings : null;
  }

  /**
   * A class without dates in FAP's schedule text gets its first and last day from FAP's
   * class list, when the list shows them.
   */
  function withListDates(entry) {
    if (Core.classDateSpan(entry.sessions)) return entry;
    const { row } = classListInfo(entry);
    if (!row || !row.startDate || !row.endDate) return entry;
    return { ...entry, sessions: entry.sessions.map((s) => ({ ...s, from: row.startDate, to: row.endDate })) };
  }

  /** When other classes of the subject meet in this slot; "" means the standard time. */
  function usualTime(subjectId, { day, slot }) {
    const sameSlot = state.courseEntries
      .filter((e) => e.subjectId === subjectId)
      .flatMap((e) => e.sessions)
      .filter((s) => s.slot === slot && s.time);
    const match = sameSlot.find((s) => s.day === day) || sameSlot[0];
    return match ? match.time : "";
  }

  /** The class saved as the student's for this subject (by hand, by transfer or from FAP). */
  function isSavedClass(entry) {
    const mine = myClasses()[entry.subjectId];
    if (!mine) return false;
    if (mine.courseId) return mine.courseId === entry.courseId;
    return Boolean(mine.label) && sameText(mine.label, entry.classShortName);
  }

  function isMyClass(entry) {
    return isEnrolledIn(entry) || isSavedClass(entry);
  }

  /**
   * A transfer request sent from here that FAP has not carried out yet. When the
   * attendance report could be read, it decides. Otherwise guess: FAP leaves the
   * student's own class out of the open list, so a requested class still listed
   * as open has not been granted yet.
   */
  /** The newest request sent from here for a subject in the selected term, or null. */
  function latestRequest(subjectId) {
    return (
      state.sentTransfers.find((s) => s.subjectId === subjectId && s.termId === state.selectedTermId) || null
    );
  }

  function isPending(entry) {
    const mine = myClasses()[entry.subjectId];
    if (!mine || mine.source !== "transfer" || !isSavedClass(entry)) return false;
    // FAP answered no: nothing is pending any more.
    const request = latestRequest(entry.subjectId);
    if (request && request.verdict === "rejected" && sameText(request.classShortName, entry.classShortName)) {
      return false;
    }
    if (enrolledCourse(entry.subjectCode) !== undefined) return !isEnrolledIn(entry);
    return !entry.isFull;
  }

  function optionsForActiveSubject() {
    const entries = state.courseEntries.filter(
      (e) => e.subjectId === state.activeSubjectId && !(e.isFull && isMyClass(e))
    );
    return Core.rankOptions(entries.map(withListDates), weekSessions(state.activeSubjectId));
  }

  /**
   * What FAP's class list says about a class: { row, loading }. row is null when the
   * list has no such class or has not been read.
   */
  function classListInfo(entry) {
    const list = state.classLists[`${state.selectedTermId}|${entry.subjectId}`];
    if (!list) return { row: null, loading: true };
    return { row: list.rows ? Core.findClassListRow(entry, list.rows) : null, loading: list.loading && !list.rows };
  }

  /** Subjects worth planning: FAP lets the student move, and some class is open. */
  function plannableSubjects() {
    return state.subjects.filter((s) =>
      state.courseEntries.some((e) => e.subjectId === s.subjectId && !e.isFull && e.sessions.length > 0)
    );
  }

  /** Days at school in the week as it is now. */
  function currentStudyDays() {
    return new Set(weekSessions(null).filter((s) => s.isClass).map((s) => s.day)).size;
  }

  /**
   * Best ways to change the given subjects together (see combo_planner.js). Everything
   * else in the week stays fixed; the day and part-of-day filters are the wishes.
   * Only plans better than the week as it is are kept: fewer broken wishes, fewer days at
   * school, or as many days with fewer empty slots between classes.
   * Resolves to { plans, truncated, baseline: { violations, studyDays, gaps } }.
   */
  function suggestPlans(subjectIds) {
    const ids = new Set(subjectIds);
    const week = weekSessions(null);
    const subjects = state.subjects
      .filter((s) => ids.has(s.subjectId))
      .map((subj) => {
        const mine = myClasses()[subj.subjectId];
        return {
          subjectId: subj.subjectId,
          subjectCode: subj.subjectCode,
          // weekSessions fills in the time of hours ticked by hand.
          current: mine ? { label: mine.label, courseId: mine.courseId, sessions: week.filter((s) => s.id === subj.subjectId) } : null,
          options: state.courseEntries.filter(
            (e) => e.subjectId === subj.subjectId && !e.isFull && e.sessions.length > 0 && !isMyClass(e)
          )
        };
      });
    const { period, daysOff } = state.filters;
    const wishes = { period, daysOff, hideClash: false, hideFull: false, query: "", cell: null };
    const accept = (x) => Core.matchesFilters({ entry: { classShortName: "", isFull: false, ...x }, clashes: [] }, wishes);
    const result = Planner.planCombinations({
      subjects,
      fixed: week.filter((s) => !ids.has(s.id)),
      accept,
      maxPlans: 8
    });
    const baseline = result.plans.find((p) => p.changes === 0) || {
      violations: subjects.filter((s) => s.current && s.current.sessions.length > 0 && !accept({ sessions: s.current.sessions })).length,
      studyDays: currentStudyDays(),
      gaps: Planner.countGaps(week.filter((s) => s.isClass))
    };
    const better = (p) =>
      p.violations < baseline.violations ||
      (p.violations === baseline.violations &&
        (p.studyDays < baseline.studyDays || (p.studyDays === baseline.studyDays && p.gaps < baseline.gaps)));
    // A plan that only adds requests to another one with the same outcome is left out.
    const sameOutcome = (a, b) => a.violations === b.violations && a.studyDays === b.studyDays && a.gaps === b.gaps;
    const kept = [];
    for (const p of result.plans) {
      if (p.changes === 0 || !better(p)) continue;
      if (kept.some((k) => sameOutcome(k, p) && k.changes < p.changes)) continue;
      kept.push(p);
    }
    return {
      plans: kept.slice(0, 3),
      truncated: result.truncated,
      baseline: { violations: baseline.violations, studyDays: baseline.studyDays, gaps: baseline.gaps }
    };
  }

  App.rules = Object.freeze({
    activeSubject,
    enrolledCourse,
    isEnrolledIn,
    isMyClass,
    isPending,
    isSameCourse,
    classListInfo,
    withListDates,
    currentStudyDays,
    plannableSubjects,
    suggestPlans,
    latestRequest,
    optionsForActiveSubject,
    sameText,
    weekSessions
  });
})((globalThis.FapSwitcher = globalThis.FapSwitcher || {}));
