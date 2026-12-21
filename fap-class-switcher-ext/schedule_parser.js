// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.FapSwitcherCore = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DAYS_ORDER = ["T2", "T3", "T4", "T5", "T6", "T7"];

  const DAY_ALIASES = {
    mon: "T2",
    monday: "T2",
    t2: "T2",
    thu2: "T2",
    "thứ2": "T2",
    "2": "T2",
    tue: "T3",
    tues: "T3",
    tuesday: "T3",
    t3: "T3",
    thu3: "T3",
    "thứ3": "T3",
    "3": "T3",
    wed: "T4",
    wednesday: "T4",
    t4: "T4",
    thu4: "T4",
    "thứ4": "T4",
    "4": "T4",
    thu: "T5",
    thur: "T5",
    thurs: "T5",
    thursday: "T5",
    t5: "T5",
    thu5: "T5",
    "thứ5": "T5",
    "5": "T5",
    fri: "T6",
    friday: "T6",
    t6: "T6",
    thu6: "T6",
    "thứ6": "T6",
    "6": "T6",
    sat: "T7",
    saturday: "T7",
    t7: "T7",
    thu7: "T7",
    "thứ7": "T7",
    "7": "T7",
    sun: "CN",
    sunday: "CN",
    cn: "CN",
    chunhat: "CN"
  };

  const DEFAULT_SLOT_TIMES = {
    1: "07:30 - 09:50",
    2: "10:00 - 12:20",
    3: "12:50 - 15:10",
    4: "15:20 - 17:40",
    5: "17:50 - 20:10",
    6: "20:20 - 22:40"
  };

  function normalizeDayToken(rawDay) {
    if (!rawDay) return null;
    const cleaned = String(rawDay)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "");
    return DAY_ALIASES[cleaned] || null;
  }

  function extractShortClassName(rawLabel) {
    if (!rawLabel) return "";
    const text = String(rawLabel).trim();
    const parts = text.split(/\s*[—–]\s*|\s+-\s+(?=(?:Spring|Summer|Fall|Winter)\d{4}\b)/i);
    return (parts[0] || text).trim();
  }

  function extractSubjectCode(rawSubjectLabel) {
    if (!rawSubjectLabel) return "";
    const text = String(rawSubjectLabel).trim();
    const match = text.match(/^([A-Za-z]{2,5}\d{2,4}[A-Za-z]?)\b/);
    return match ? match[1] : text;
  }

  /**
   * Parses FAP course schedule description string, e.g.:
   * "Tue: Slot: 2 - Time: (10:00-12:20) - RoomNo: BE-319 - Lecture:  \nThu: Slot: 1 - Time: (7:30-9:50) - RoomNo: BE-408 - Lecture:  "
   */
  function parseScheduleDescription(description) {
    if (!description || typeof description !== "string") {
      return [];
    }

    const lines = description
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const sessions = [];
    const seenKeys = new Map();

    for (const line of lines) {
      const daySlotMatch = line.match(
        /^\s*([A-Za-z0-9À-ỹ\s]+?)\s*:\s*Slot\s*:\s*(\d+)/i
      );
      if (!daySlotMatch) {
        continue;
      }

      const day = normalizeDayToken(daySlotMatch[1]);
      const slot = Number.parseInt(daySlotMatch[2], 10);
      if (!day || !Number.isFinite(slot) || slot < 1 || slot > 12) {
        continue;
      }

      const timeMatch = line.match(/Time\s*:\s*\(([^)]*)\)/i);
      const roomMatch = line.match(/RoomNo\s*:\s*(.*?)(?:\s*-\s*Lecture\s*:|$)/i);
      const lectureMatch = line.match(/Lecture\s*:\s*(.*?)\s*$/i);

      const time = timeMatch ? timeMatch[1].trim() : DEFAULT_SLOT_TIMES[slot] || "";
      // A dated line ends with its date, which is not part of the room or lecturer.
      const undated = (text) => text.replace(/\s*-?\s*\b\d{1,2}\/\d{1,2}\/\d{4}\b.*$/, "").trim();
      const room = roomMatch ? undated(roomMatch[1]) : "";
      const lecturer = lectureMatch ? undated(lectureMatch[1]) : "";

      // A line that names a date is one real meeting: lines of the same weekly slot are
      // merged, keeping their dates.
      const date = isoFromDmy(line);
      const dedupKey = `${day}_S${slot}_${room}`;
      const known = seenKeys.get(dedupKey);
      if (known) {
        if (date && known.dates && !known.dates.includes(date)) known.dates.push(date);
        continue;
      }
      const session = { day, slot, time, room, lecturer, raw: line };
      if (date) session.dates = [date];
      seenKeys.set(dedupKey, session);
      sessions.push(session);
    }

    for (const s of sessions) if (s.dates) s.dates.sort();
    return sessions;
  }

  /**
   * Whether a course label ("SE1801 — Spring2027") belongs to the term. Labels
   * without a term suffix are kept. "Spring 2027" and "Spring2027" are the same term.
   */
  function isCourseOfTerm(courseLabel, termLabel) {
    if (!termLabel) return true;
    const suffix = String(courseLabel || "").match(/[—–-]\s*((?:Spring|Summer|Fall|Winter)\s*\d{4})\b/i);
    if (!suffix) return true;
    const norm = (text) => String(text).replace(/\s+/g, "").toLowerCase();
    return norm(suffix[1]) === norm(termLabel);
  }

  /**
   * Removes, in place, courses not seen open within ttlMs (cancelled classes,
   * past terms), then subjects and terms left empty.
   * knownByTerm: termKey -> subjectId -> courseId -> { lastSeenOpenAt, ... }
   */
  function pruneKnownCourses(knownByTerm, now, ttlMs) {
    for (const termKey of Object.keys(knownByTerm)) {
      const bySubject = knownByTerm[termKey];
      if (bySubject && typeof bySubject === "object") {
        for (const subjectId of Object.keys(bySubject)) {
          const byCourse = bySubject[subjectId];
          if (byCourse && typeof byCourse === "object") {
            for (const courseId of Object.keys(byCourse)) {
              const seenAt = Number(byCourse[courseId] && byCourse[courseId].lastSeenOpenAt);
              if (!Number.isFinite(seenAt) || now - seenAt > ttlMs) delete byCourse[courseId];
            }
          }
          if (!byCourse || typeof byCourse !== "object" || Object.keys(byCourse).length === 0) {
            delete bySubject[subjectId];
          }
        }
      }
      if (!bySubject || typeof bySubject !== "object" || Object.keys(bySubject).length === 0) {
        delete knownByTerm[termKey];
      }
    }
    return knownByTerm;
  }

  const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

  function decodeHtmlEntities(text) {
    return String(text || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
      if (body[0] === "#") {
        const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      const named = NAMED_ENTITIES[body.toLowerCase()];
      return named === undefined ? whole : named;
    });
  }

  function attrOf(attrs, name) {
    const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
    return m ? decodeHtmlEntities(m[1] !== undefined ? m[1] : m[2]) : null;
  }

  function selectOptions(html, id) {
    const select = html.match(
      new RegExp(`<select\\b[^>]*\\bid\\s*=\\s*["']${id}["'][^>]*>([\\s\\S]*?)</select>`, "i")
    );
    if (!select) return null;
    return Array.from(select[1].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi), (m) => ({
      value: attrOf(m[1], "value") || "",
      selected: /(?:^|\s)selected(?=\s|=|$)/i.test(m[1]),
      termId: attrOf(m[1], "data-report-term-id"),
      text: decodeHtmlEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()
    }));
  }

  /** "Software Testing (SWT301) (SE1801)" -> { subjectCode: "SWT301", group: "SE1801" } */
  function parseCourseLabel(label) {
    const m = String(label || "").match(/\(([^()]+)\)\s*\(([^()]*)\)\s*$/);
    if (!m) return { subjectCode: "", group: "" };
    const code = m[1].trim();
    return {
      subjectCode: /^[A-Za-z]{2,6}\d{2,4}[A-Za-z]?$/.test(code) ? code : "",
      group: m[2].trim()
    };
  }

  /**
   * The student's own classes, read from the term and course pickers of
   * /Report/Attendance or /Report/Grade (full page or partial):
   *   { selectedTermId, terms: [{ id, label }], courses: [{ courseId, termId, label, subjectCode, group }] }
   * Returns null when the page has neither picker (login page, changed layout).
   */
  function parseMyCoursesHtml(html) {
    const source = typeof html === "string" ? html : "";
    for (const prefix of ["attendance-report", "grade-report"]) {
      const termOptions = selectOptions(source, `${prefix}-term`);
      if (!termOptions) continue;
      const selected = termOptions.find((o) => o.selected && o.value);
      const selectedTermId = selected ? selected.value : null;
      const courses = (selectOptions(source, `${prefix}-course`) || [])
        .filter((o) => o.value)
        .map((o) => ({
          courseId: o.value,
          termId: o.termId || selectedTermId || "",
          label: o.text,
          ...parseCourseLabel(o.text)
        }));
      return {
        selectedTermId,
        terms: termOptions.filter((o) => o.value).map((o) => ({ id: o.value, label: o.text })),
        courses
      };
    }
    // A student with no class at all gets an empty-state card instead of the pickers.
    if (/\bfap-empty-(?:state|card)\b/.test(source)) {
      return { selectedTermId: null, terms: [], courses: [] };
    }
    return null;
  }

  // FPT terms run four months each: Spring from January, Summer from May, Fall from September.
  const TERM_START_MONTH = { spring: 0, "xuân": 0, summer: 4, "hè": 4, fall: 8, thu: 8 };

  /** "Spring2027", "Fall 2026", "Hè 2027" -> { start, end } (local dates), or null. */
  function parseTermDates(label) {
    const m = String(label || "").match(/(spring|summer|fall|xuân|hè|thu)\s*[-_]?\s*(\d{4})/i);
    if (!m) return null;
    const month = TERM_START_MONTH[m[1].toLowerCase()];
    const year = Number(m[2]);
    return { start: new Date(year, month, 1), end: new Date(year, month + 4, 0, 23, 59, 59) };
  }

  /**
   * The term to show first, in this order: the one picked on FAP's own form, the one
   * the student picked last time (if still offered), FAP's default, the term running
   * now, the next one to start, else the last listed. terms: [{ value, label, isDefault }].
   */
  function chooseDefaultTerm(terms, { pageValue = "", savedValue = "", now = new Date() } = {}) {
    if (!Array.isArray(terms) || terms.length === 0) return null;
    const byValue = (v) => (v ? terms.find((t) => String(t.value) === String(v)) : undefined);
    const picked = byValue(pageValue) || byValue(savedValue) || terms.find((t) => t.isDefault);
    if (picked) return picked;

    const dated = terms
      .map((term) => ({ term, dates: parseTermDates(term.label) }))
      .filter((x) => x.dates)
      .sort((a, b) => a.dates.start - b.dates.start);
    const running = dated.find((x) => x.dates.start <= now && now <= x.dates.end);
    const upcoming = dated.find((x) => x.dates.start > now);
    const chosen = running || upcoming;
    return chosen ? chosen.term : terms[terms.length - 1];
  }

  /** Monday 00:00 (local) of the week holding date. */
  function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  /**
   * Which weeks of the timetable to read for a term, as their Mondays, and the dates a
   * class must fall in to belong to the term (null: the label carries no dates).
   * Starts this week while the term runs, else at its first week (a term not started
   * yet, or one already over), so another term's classes are never read as this one's.
   */
  function planTimetableWeeks(termLabel, { now = new Date(), maxWeeks = 6 } = {}) {
    const range = parseTermDates(termLabel);
    const thisWeek = mondayOf(now);
    const first = !range || (range.start <= now && now <= range.end) ? thisWeek : mondayOf(range.start);
    const mondays = [];
    for (let week = 0; week < maxWeeks; week += 1) {
      const monday = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 7 * week);
      if (range && monday > range.end) break;
      mondays.push(monday);
    }
    return { mondays, range };
  }

  const WEEK_COLUMNS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

  /** The date a session of the week starting on monday falls on ("T2".."CN"), or null. */
  function sessionDate(monday, day) {
    const col = WEEK_COLUMNS.indexOf(day);
    if (col < 0) return null;
    return new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + col);
  }

  function textOf(html) {
    return decodeHtmlEntities(String(html || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  }

  /** Text of the block that holds the given icon class, without the icon. */
  function textAfterIcon(html, icon) {
    const m = html.match(new RegExp(`<i[^>]*class=["'][^"']*\\b${icon}\\b[^"']*["'][^>]*>\\s*</i>([\\s\\S]*?)</div>`, "i"));
    return m ? textOf(m[1]) : "";
  }

  /** "12h30-14h45" or "7:30 - 9:50" -> "12:30-14:45" */
  function normalizeTimeRange(text) {
    const m = String(text || "").match(/(\d{1,2})\s*[h:]\s*(\d{2})\s*-\s*(\d{1,2})\s*[h:]\s*(\d{2})/i);
    return m ? `${Number(m[1])}:${m[2]}-${Number(m[3])}:${m[4]}` : "";
  }

  /**
   * Sessions of one week from the FAP v2 weekly timetable (the partial of
   * /WeeklyTimetable/WeekPartial, or the full page once it has loaded):
   *   { empty, sessions: [{ day, date, slot, time, code, group, room, lecturer }] }
   * Returns null when the markup is not a timetable (login page, changed layout).
   */
  function parseWeekTimetableHtml(html) {
    const source = typeof html === "string" ? html : "";
    const gridAt = source.search(/class=["'][^"']*\bweekly-timetable-grid\b/);
    if (gridAt < 0) {
      return /\bfap-empty-(?:state|card)\b/.test(source) ? { empty: true, sessions: [] } : null;
    }
    const tableEnd = source.indexOf("</table>", gridAt);
    const table = source.slice(gridAt, tableEnd < 0 ? undefined : tableEnd);

    const head = table.match(/<thead[\s\S]*?<\/thead>/i);
    const dates = head
      ? Array.from(head[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi), (m) => {
          const d = textOf(m[1]).match(/(\d{1,2}\/\d{1,2})/);
          return d ? d[1] : "";
        }).slice(1)
      : [];
    if (dates.length !== WEEK_COLUMNS.length) return null;

    const body = table.match(/<tbody[\s\S]*?<\/tbody>/i);
    const sessions = [];
    for (const row of (body ? body[0] : "").split(/<tr\b/i).slice(1)) {
      const slotMatch = row.match(/<th\b[^>]*>([\s\S]*?)<\/th>/i);
      const slot = slotMatch ? Number.parseInt(textOf(slotMatch[1]), 10) : NaN;
      if (!Number.isFinite(slot)) continue;
      const cells = row.split(/<td\b/i).slice(1);
      cells.slice(0, WEEK_COLUMNS.length).forEach((cell, col) => {
        // One block per class that meets in this cell.
        for (const block of cell.split(/(?=<div[^>]*\bweekly-timetable-cell-title\b)/i).slice(1)) {
          const title = block.match(/weekly-timetable-cell-title[^>]*>([\s\S]*?)<\/div>/i);
          const [code = "", ...rest] = textOf(title && title[1]).split(" - ");
          const timeMatch = block.match(/<span[^>]*\bfw-bold\b[^>]*>([\s\S]*?)<\/span>/i);
          const time = normalizeTimeRange(timeMatch && textOf(timeMatch[1]));
          if (!code.trim() || !time) continue;
          sessions.push({
            day: WEEK_COLUMNS[col],
            date: dates[col],
            slot,
            time,
            code: code.trim(),
            group: rest.join(" - ").trim(),
            room: textAfterIcon(block, "ri-map-pin-line"),
            lecturer: textAfterIcon(block, "ri-user-line")
          });
        }
      });
    }
    return { empty: false, sessions };
  }

  /**
   * Classes that just got a free seat: open now, and either full in the previous
   * scan or not seen in it at all. skipSubjectIds: subjects whose previous data
   * cannot be compared (failed to load, or the student just moved).
   */
  function findOpenings(previousEntries, nextEntries, skipSubjectIds) {
    const skip = skipSubjectIds instanceof Set ? skipSubjectIds : new Set(skipSubjectIds || []);
    const before = new Map((previousEntries || []).map((e) => [e.uniqueKey, e]));
    return (nextEntries || []).filter((e) => {
      if (e.isFull || skip.has(e.subjectId)) return false;
      const prev = before.get(e.uniqueKey);
      return !prev || prev.isFull;
    });
  }

  /** "28/09/2026 11:17" (FAP's local time) -> Date, or null. */
  function parseFapDateTime(text) {
    const m = String(text || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (!m) return null;
    return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0));
  }

  const NO_VALUE = /^[\s—–-]*$/;

  /**
   * What a status or result text means: "rejected", "approved", "pending", or "unknown".
   * FAP's exact words are not documented, so this goes by common Vietnamese and English
   * words; the panel always shows FAP's own text next to it. Negatives are checked first
   * ("không chấp nhận" contains "chấp nhận", "chưa duyệt" contains "duyệt").
   */
  function classifyApplicationStatus(text) {
    const t = String(text || "").toLowerCase();
    if (NO_VALUE.test(t)) return "unknown";
    if (/từ chối|không\s*(?:được\s*)?(?:chấp nhận|duyệt|đồng ý)|bị hủy|đã hủy|reject|denied|declined|refused|cancel/.test(t)) {
      return "rejected";
    }
    if (/chưa|chờ|đang\s*xử lý|đang\s*duyệt|mới gửi|pending|waiting|processing|in progress|submitted|^new$/.test(t)) {
      return "pending";
    }
    if (/chấp nhận|đồng ý|đã duyệt|phê duyệt|thành công|hoàn thành|approved|accepted|success|completed|^done$/.test(t)) {
      return "approved";
    }
    return "unknown";
  }

  /** The verdict of one application: the result column decides once it has one. */
  function applicationVerdict(app) {
    const fromResult = classifyApplicationStatus(app.result);
    if (fromResult !== "unknown") return fromResult;
    const fromStatus = classifyApplicationStatus(app.status);
    // A finished status with no readable result is still not a yes or no.
    return fromStatus === "pending" ? "pending" : NO_VALUE.test(app.result || "") ? fromStatus : "unknown";
  }

  /**
   * The student's applications from FAP v2 /Application:
   *   [{ type, content, status, result, processorNote, resultNote, submittedAt, respondedAt, verdict }]
   * (dates as ISO strings). [] when the list is empty, null when the page is not that list.
   * Columns go by position (FAP's layout), as there is no id or class in a row.
   */
  function parseApplicationsHtml(html) {
    const source = typeof html === "string" ? html : "";
    const tables = Array.from(source.matchAll(/<table\b[\s\S]*?<\/table>/gi), (m) => m[0]);
    const table = tables.find((t) => {
      const head = t.match(/<thead[\s\S]*?<\/thead>/i);
      return head && (head[0].match(/<th\b/gi) || []).length >= 8;
    });
    if (!table) {
      return /\bfap-empty-(?:state|card)\b/.test(source) || /\bfap-result-card\b/.test(source) ? [] : null;
    }
    const body = table.match(/<tbody[\s\S]*?<\/tbody>/i);
    const apps = [];
    for (const row of (body ? body[0] : "").split(/<tr\b/i).slice(1)) {
      const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), (m) => textOf(m[1]));
      if (cells.length < 8) continue;
      const [type, content, status, result, processorNote, resultNote, submitted, responded] = cells;
      const clean = (v) => (NO_VALUE.test(v) ? "" : v);
      const submittedAt = parseFapDateTime(submitted);
      const respondedAt = parseFapDateTime(responded);
      const app = {
        type,
        content: clean(content),
        status,
        result: clean(result),
        processorNote: clean(processorNote),
        resultNote: clean(resultNote),
        submittedAt: submittedAt ? submittedAt.toISOString() : "",
        respondedAt: respondedAt ? respondedAt.toISOString() : ""
      };
      app.verdict = applicationVerdict(app);
      apps.push(app);
    }
    return apps;
  }

  /** Class transfer requests ("Xin chuyển lớp"), not other kinds of application. */
  function isTransferApplication(app) {
    return /chuyển\s*lớp|đổi\s*lớp|class\s*(?:transfer|change)|change\s*(?:of\s*)?class|transfer\s*class/i.test(
      String(app && app.type)
    );
  }

  /**
   * Pairs each request sent from the extension ({ at: ms, reason }) with the FAP row sent
   * closest in time (within toleranceMs) that is a transfer request, or that carries the
   * same reason text (in case FAP names the request type differently). FAP shows minutes,
   * and its clock may differ a little from the student's. Each row is used once.
   */
  const squashText = (v) => String(v || "").replace(/\s+/g, " ").trim().toLowerCase();

  /** A FAP row that may be this sent request: a transfer, or the same reason. */
  function couldBeSent(row, sent) {
    return isTransferApplication(row) || Boolean(sent.reason && squashText(row.content) === squashText(sent.reason));
  }

  /**
   * Whether FAP's request list gained a request like `sent` ({ at: ms, reason }) between
   * two reads: true or false, or undefined when either list could not be read.
   */
  function applicationAdded(before, after, sent, toleranceMs = 10 * 60 * 1000) {
    if (!Array.isArray(before) || !Array.isArray(after) || !sent) return undefined;
    const count = (apps) =>
      apps.filter(
        (row) => row.submittedAt && couldBeSent(row, sent) && Math.abs(Date.parse(row.submittedAt) - sent.at) <= toleranceMs
      ).length;
    return count(after) > count(before);
  }

  function matchSentApplications(sent, apps, toleranceMs = 10 * 60 * 1000) {
    const rows = (apps || []).filter((a) => a.submittedAt);
    const used = new Set();
    const out = new Map();
    const ordered = [...(sent || [])].sort((a, b) => b.at - a.at);
    for (const s of ordered) {
      let best = null;
      for (const row of rows) {
        if (used.has(row)) continue;
        if (!couldBeSent(row, s)) continue;
        const gap = Math.abs(Date.parse(row.submittedAt) - s.at);
        if (gap <= toleranceMs && (!best || gap < best.gap)) best = { row, gap };
      }
      if (best) {
        used.add(best.row);
        out.set(s, best.row);
      }
    }
    return out;
  }

  // ---- class list with student counts (FAP v2 /StudentClasses) ----

  /** Lower case, no Vietnamese marks: "Sĩ số" -> "si so". */
  function foldText(text) {
    return String(text || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/đ/gi, "d")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  // Header words, checked in this order; each column is taken once.
  // "Lớp môn" is the class and "Môn học" the subject, so the class is matched first.
  const CLASS_LIST_COLUMNS = [
    ["startDate", /\b(?:ngay bat dau|bat dau|start date|starts?)\b/],
    ["endDate", /\b(?:ngay ket thuc|ket thuc|end date|ends?)\b/],
    ["count", /\b(?:so luong|si so|so sv|sinh vien|students?|enrolled)\b/],
    ["status", /\b(?:trang thai|status)\b/],
    ["className", /\b(?:lop|class|course|group)\b/],
    ["subject", /\b(?:mon|subject)\b/]
  ];

  const DETAIL_HREF = /^\/StudentClasses\/Detail\/[^/?#\s"'<>]+(?:\?[^#\s"'<>]*)?$/i;

  /**
   * Classes from FAP v2 /StudentClasses, found by the table's headers:
   *   [{ courseId, detailHref, subjectText, className, studentCount, capacity, status }]
   * studentCount is null when the cell is not a number; capacity is set when the cell
   * reads "28 / 35". [] for an empty table,
   * null when the page has no such table (login page, changed layout).
   */
  function parseClassListHtml(html) {
    const source = typeof html === "string" ? html : "";
    for (const table of source.match(/<table\b[\s\S]*?<\/table>/gi) || []) {
      const head = table.match(/<thead[\s\S]*?<\/thead>/i);
      if (!head) continue;
      const headers = Array.from(head[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi), (m) => foldText(textOf(m[1])));
      const col = {};
      headers.forEach((text, index) => {
        const hit = CLASS_LIST_COLUMNS.find(([name, re]) => col[name] === undefined && re.test(text));
        if (hit) col[hit[0]] = index;
      });
      if (col.count === undefined || col.className === undefined) continue;

      const body = table.match(/<tbody[\s\S]*?<\/tbody>/i);
      const rows = [];
      for (const row of (body ? body[0] : "").split(/<tr\b/i).slice(1)) {
        const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), (m) => m[1]);
        if (cells.length <= Math.max(col.count, col.className)) continue; // "no data" row
        const cell = (name) => (col[name] === undefined || cells[col[name]] === undefined ? "" : textOf(cells[col[name]]));
        const className = cell("className");
        if (!className) continue;
        const hrefs = Array.from(row.matchAll(/href=["']([^"']+)["']/gi), (m) => decodeHtmlEntities(m[1]));
        const detailHref = hrefs.find((href) => DETAIL_HREF.test(href)) || "";
        const idMatch = detailHref.match(/\/Detail\/([^/?#]+)/i);
        const count = cell("count").match(/^(\d{1,4})(?![\d.,]\d)(?:\s*\/\s*(\d{1,4}))?/);
        rows.push({
          courseId: idMatch ? decodeURIComponent(idMatch[1]) : "",
          detailHref,
          subjectText: cell("subject"),
          className,
          studentCount: count ? Number(count[1]) : null,
          capacity: count && count[2] ? Number(count[2]) : null,
          startDate: isoFromDmy(cell("startDate")),
          endDate: isoFromDmy(cell("endDate")),
          status: cell("status")
        });
      }
      return rows;
    }
    return null;
  }

  /** True when the text names the subject code as a whole word ("PRN212" in "Basic (PRN212)"). */
  function mentionsSubject(text, code) {
    const wanted = String(code || "").trim().toUpperCase();
    if (!wanted) return false;
    return new RegExp(`(^|[^A-Z0-9])${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Z0-9])`).test(
      String(text || "").toUpperCase()
    );
  }

  /**
   * The /StudentClasses row of one class: same course id, else the only row with the
   * same class name and subject code (class names repeat across subjects). Or null.
   */
  function findClassListRow(entry, rows) {
    const id = String(entry.courseId || "");
    const byId = (rows || []).find((r) => r.courseId && r.courseId === id);
    if (byId) return byId;
    const name = String(entry.classShortName || "").trim().toUpperCase();
    const same = (rows || []).filter(
      (r) => name && r.className.trim().toUpperCase() === name && mentionsSubject(r.subjectText, entry.subjectCode)
    );
    return same.length === 1 ? same[0] : null;
  }

  function formatSessionsSummary(sessions) {
    if (!Array.isArray(sessions) || sessions.length === 0) {
      return "Chưa có lịch chi tiết";
    }
    return sessions.map((s) => `${s.day} slot ${s.slot}`).join(", ");
  }

  /** Lecturers of a class in the order they first teach, each once; FAP often leaves them blank. */
  function classLecturers(sessions) {
    const seen = new Set();
    const names = [];
    for (const s of Array.isArray(sessions) ? sessions : []) {
      const name = String((s && s.lecturer) || "").replace(/\s+/g, " ").trim();
      const key = foldText(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
    return names;
  }

  function cellKey(day, slot) {
    return `${day}-${slot}`;
  }

  /** "07:30-9:50" -> "7:30 - 9:50" */
  function formatTime(time) {
    return String(time || "")
      .replace(/\b0(\d:)/g, "$1")
      .replace(/\s*-\s*/, " - ");
  }

  /**
   * [start, end] of a session in minutes. The slot number alone is not enough:
   * some subjects run shorter slots, e.g. Saturday slot 2 at 9:10-10:40.
   */
  function sessionRange(session) {
    const time = session.time || DEFAULT_SLOT_TIMES[session.slot] || "";
    const m = time.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
    return m ? [m[1] * 60 + Number(m[2]), m[3] * 60 + Number(m[4])] : null;
  }

  // ---- real dates (the classes of one term run in different blocks) ----

  const WEEKDAY_TOKENS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

  /** The first "07/10/2026" in the text -> "2026-10-07", or "". */
  function isoFromDmy(text) {
    const m = String(text || "").match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (!m) return "";
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (day < 1 || day > 31 || month < 1 || month > 12) return "";
    return `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  /** "2027-01-05" -> "T3" */
  function weekdayOfIso(iso) {
    const t = Date.parse(`${iso}T00:00:00Z`);
    return Number.isNaN(t) ? "" : WEEKDAY_TOKENS[new Date(t).getUTCDay()];
  }

  /** The first day on or after iso that falls on the weekday ("T2"...), or "". */
  function firstWeekdayFrom(iso, day) {
    const target = WEEKDAY_TOKENS.indexOf(day);
    const t = Date.parse(`${iso}T00:00:00Z`);
    if (target < 0 || Number.isNaN(t)) return "";
    const d = new Date(t);
    d.setUTCDate(d.getUTCDate() + ((target - d.getUTCDay() + 7) % 7));
    return d.toISOString().slice(0, 10);
  }

  /** The real dates a session meets on, when FAP gave them. */
  function sessionDates(session) {
    return Array.isArray(session.dates) && session.dates.length > 0 ? session.dates : null;
  }

  /** First and last day a session meets: from its dates, or a { from, to } range. Or null. */
  function sessionSpan(session) {
    const dates = sessionDates(session);
    if (dates) {
      return dates.reduce(
        (span, d) => ({ from: d < span.from ? d : span.from, to: d > span.to ? d : span.to }),
        { from: dates[0], to: dates[0] }
      );
    }
    return session.from && session.to ? { from: session.from, to: session.to } : null;
  }

  /** First and last day of a class, over all its sessions. Or null. */
  function classDateSpan(sessions) {
    let span = null;
    for (const s of sessions || []) {
      const one = sessionSpan(s);
      if (!one) continue;
      span = span
        ? { from: one.from < span.from ? one.from : span.from, to: one.to > span.to ? one.to : span.to }
        : one;
    }
    return span;
  }

  /** { from: "2027-01-05", to: "2027-02-23" } -> "05/01 – 23/02" */
  function formatDateSpan(span) {
    if (!span) return "";
    const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    return span.from === span.to ? dm(span.from) : `${dm(span.from)} – ${dm(span.to)}`;
  }

  /**
   * null when two sessions never meet at the same moment, else { certain }. The same
   * weekday and hours are not enough: classes of one term run in different blocks.
   * - both list their dates: a shared date is needed
   * - hours the student marked busy repeat every week
   * - dates or { from, to } ranges on both sides: the ranges must share that weekday
   * - a side without any date: maybe (certain: false), the block is unknown
   */
  function overlapInfo(a, b) {
    if (a.day !== b.day) return null;
    const x = sessionRange(a);
    const y = sessionRange(b);
    if (x && y ? !(x[0] < y[1] && y[0] < x[1]) : a.slot !== b.slot) return null;

    const datesA = sessionDates(a);
    const datesB = sessionDates(b);
    if (datesA && datesB) return datesA.some((d) => datesB.includes(d)) ? { certain: true } : null;
    if (a.isClass === false || b.isClass === false) return { certain: true };

    const spanA = sessionSpan(a);
    const spanB = sessionSpan(b);
    if (!spanA || !spanB) return { certain: false };
    const from = spanA.from > spanB.from ? spanA.from : spanB.from;
    const to = spanA.to < spanB.to ? spanA.to : spanB.to;
    if (from > to) return null;
    const known = datesA || datesB;
    if (known) return known.some((d) => d >= from && d <= to) ? { certain: true } : null;
    const first = firstWeekdayFrom(from, a.day);
    return first && first <= to ? { certain: true } : null;
  }

  /** Whether two sessions may meet at the same moment (a possible clash counts). */
  function sessionsOverlap(a, b) {
    return overlapInfo(a, b) !== null;
  }

  /**
   * The meetings of one class, from FAP's attendance report with that class chosen:
   * [{ date, day, time, room }] by date. [] for an empty table, null when the page has
   * no meeting table.
   */
  function parseAttendanceSessionsHtml(html) {
    const source = typeof html === "string" ? html : "";
    for (const table of source.match(/<table\b[\s\S]*?<\/table>/gi) || []) {
      const head = table.match(/<thead[\s\S]*?<\/thead>/i);
      const headers = head
        ? Array.from(head[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi), (m) => foldText(textOf(m[1])))
        : [];
      const marked = /^<table\b[^>]*attendance-session-sheet/i.test(table);
      const find = (re) => headers.findIndex((t) => re.test(t));
      let dateCol = find(/\b(?:study date|ngay hoc|date|ngay)\b/);
      if (!marked && dateCol < 0) continue;
      if (dateCol < 0) dateCol = 1;
      let timeCol = find(/\b(?:study slot|slot|ca hoc|gio hoc|time)\b/);
      if (timeCol < 0) timeCol = dateCol + 1;
      const roomCol = find(/\b(?:room|phong)\b/);

      const body = table.match(/<tbody[\s\S]*?<\/tbody>/i);
      const meetings = [];
      for (const row of (body ? body[0] : "").split(/<tr\b/i).slice(1)) {
        const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), (m) => textOf(m[1]));
        const date = isoFromDmy(cells[dateCol]);
        if (!date) continue;
        const t = String(cells[timeCol] || "").match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
        meetings.push({
          date,
          day: weekdayOfIso(date),
          time: t ? `${t[1]}:${t[2]}-${t[3]}:${t[4]}` : "",
          room: roomCol >= 0 ? cells[roomCol] || "" : ""
        });
      }
      return meetings.sort((a, b) => a.date.localeCompare(b.date));
    }
    return null;
  }

  /**
   * Weekly sessions with the dates of the meetings that fall on them (same weekday,
   * hours that meet). A session no meeting falls on stays as it is.
   */
  function withMeetingDates(sessions, meetings) {
    if (!Array.isArray(meetings) || meetings.length === 0) return sessions;
    return sessions.map((s) => {
      const range = sessionRange(s);
      const dates = meetings
        .filter((m) => {
          if (m.day !== s.day) return false;
          const r = m.time ? sessionRange({ time: m.time }) : null;
          return !range || !r || (r[0] < range[1] && range[0] < r[1]);
        })
        .map((m) => m.date);
      return dates.length > 0 ? { ...s, dates: [...new Set(dates)].sort() } : s;
    });
  }

  function sessionPeriod(session) {
    const range = sessionRange(session);
    if (!range || range[0] >= 17 * 60) return "evening";
    return range[0] < 12 * 60 ? "morning" : "afternoon";
  }

  /**
   * Days and slots the week table has to show so that every given session fits.
   * A slot is labelled with the time most of its sessions use.
   */
  function buildWeekAxes(sessions) {
    let maxSlot = 4;
    let includeSunday = false;
    const tally = {};
    for (const s of sessions) {
      if (s.slot > maxSlot) maxSlot = s.slot;
      if (s.day === "CN") includeSunday = true;
      if (!s.time) continue;
      const time = formatTime(s.time);
      tally[s.slot] = tally[s.slot] || {};
      tally[s.slot][time] = (tally[s.slot][time] || 0) + 1;
    }
    const slotTimes = {};
    for (let slot = 1; slot <= maxSlot; slot += 1) {
      const ranked = Object.entries(tally[slot] || {}).sort((a, b) => b[1] - a[1]);
      slotTimes[slot] = ranked.length > 0 ? ranked[0][0] : formatTime(DEFAULT_SLOT_TIMES[slot]);
    }
    return {
      days: includeSunday ? [...DAYS_ORDER, "CN"] : [...DAYS_ORDER],
      slots: Array.from({ length: maxSlot }, (_unused, i) => i + 1),
      slotTimes
    };
  }

  /**
   * Compares class entries with the student's week and orders them best first:
   * open before full, known hours before unknown, no clash before clash, fewer
   * days at school before more.
   *
   * busy: [{ day, slot, time, code, isClass }] - everything the student already has,
   * except the subject being changed.
   */
  function rankOptions(entries, busy) {
    const busyClassDays = new Set(busy.filter((b) => b.isClass).map((b) => b.day));

    const options = entries.map((entry) => {
      const days = new Set(busyClassDays);
      const clashes = [];
      for (const s of entry.sessions) {
        days.add(s.day);
        const byCode = new Map();
        for (const b of busy) {
          const info = overlapInfo(s, b);
          if (info) byCode.set(b.code, byCode.get(b.code) || info.certain);
        }
        for (const [code, certain] of byCode) clashes.push({ day: s.day, slot: s.slot, code, certain });
      }
      return { entry, clashes, studyDays: days.size };
    });

    // No clash, then maybe a clash (dates unknown), then a sure clash.
    const clashRank = (o) => (o.clashes.some((c) => c.certain) ? 2 : o.clashes.length > 0 ? 1 : 0);
    return options.sort(
      (a, b) =>
        Number(a.entry.isFull) - Number(b.entry.isFull) ||
        Number(a.entry.sessions.length === 0) - Number(b.entry.sessions.length === 0) ||
        clashRank(a) - clashRank(b) ||
        a.studyDays - b.studyDays ||
        a.entry.classShortName.localeCompare(b.entry.classShortName, "vi", { numeric: true })
    );
  }

  /**
   * filters: { period, daysOff: Set, hideClash, hideFull, query, cell }
   */
  function matchesFilters(option, filters) {
    const { entry, clashes } = option;
    if (filters.hideFull && entry.isFull) return false;
    if (filters.hideClash && clashes.length > 0) return false;

    const query = (filters.query || "").trim().toLowerCase();
    if (query) {
      const haystack = [entry.classShortName, ...entry.sessions.map((s) => `${s.room} ${s.lecturer}`)]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    const hasTimeFilter = filters.period !== "all" || filters.daysOff.size > 0 || filters.cell;
    if (!hasTimeFilter) return true;
    if (entry.sessions.length === 0) return false;

    if (filters.period !== "all" && entry.sessions.some((s) => sessionPeriod(s) !== filters.period)) {
      return false;
    }
    if (entry.sessions.some((s) => filters.daysOff.has(s.day))) return false;
    if (filters.cell && !entry.sessions.some((s) => cellKey(s.day, s.slot) === filters.cell)) {
      return false;
    }
    return true;
  }

  function isFullCapacityMessage(message) {
    if (!message) return false;
    return /(lớp\s*(?:đã\s*)?đầy|đầy\s*lớp|hết\s*chỗ|hết\s*slot|quá\s*sĩ\s*số|đủ\s*sĩ\s*số|class\s*is\s*full|course\s*is\s*full|full\s*capacity|no\s*available\s*seat|không\s*còn\s*chỗ)/i.test(
      String(message)
    );
  }

  // Pages under /Application/ other than Create (list, view, details of requests).
  const SUCCESS_PATH = /^\/application(?:\/|$)/i;
  const ERROR_PATH = /(?:^|\/)(?:error|errors|notfound|accessdenied)(?:[/.]|$)/i;

  function isErrorPage(pathname, html) {
    if (ERROR_PATH.test(pathname)) return true;
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return Boolean(title) && /\b(?:error|exception)\b|đã xảy ra lỗi|không tìm thấy trang/i.test(title[1]);
  }

  /**
   * Analyzes HTML + response metadata returned from POST /Application/Create.
   * ok is true only when FAP clearly confirms the request; "UNCONFIRMED" means
   * the request may or may not have been saved.
   */
  /**
   * courseStillOpenAfter: whether the class is still in FAP's open list after posting.
   * That list leaves out the student's own class, so a class that vanished may be full
   * or may be the class the student was just moved into. applicationRecorded (from
   * applicationAdded) tells them apart: true means FAP saved the request.
   */
  function analyzeSubmitResponse({ status, url, redirected, htmlText, courseStillOpenAfter, applicationRecorded }) {
    const safeHtml = typeof htmlText === "string" ? htmlText : "";
    let finalPathname = "";
    try {
      finalPathname = new URL(url, "https://fap.fpt.edu.vn").pathname.toLowerCase();
    } catch (_err) {
      finalPathname = "";
    }

    if (
      status === 401 ||
      status === 403 ||
      finalPathname.includes("/account/login") ||
      finalPathname.includes("/auth/login") ||
      /Just a moment\.\.\.|Thực hiện xác minh bảo mật|cf-browser-verification|Đăng nhập với FeID/i.test(safeHtml)
    ) {
      return {
        ok: false,
        reasonType: "AUTH_OR_CLOUDFLARE",
        message:
          "Phiên đăng nhập FAP hết hạn hoặc vướng xác minh bảo mật Cloudflare. Hãy tải lại trang FAP rồi thử lại."
      };
    }

    // Check inline sessionStorage toast injection from FAP Razor layout.
    const toastMsgMatch = safeHtml.match(
      /sessionStorage\.setItem\(\s*["']toast_message["']\s*,\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*\)/i
    );
    const toastTypeMatch = safeHtml.match(
      /sessionStorage\.setItem\(\s*["']toast_type["']\s*,\s*["']([a-zA-Z]+)["']\s*\)/i
    );

    let extractedToastMsg = "";
    if (toastMsgMatch && toastMsgMatch[1]) {
      try {
        const rawLiteral = toastMsgMatch[1];
        if (rawLiteral.startsWith('"')) {
          extractedToastMsg = JSON.parse(rawLiteral);
        } else {
          extractedToastMsg = rawLiteral.slice(1, -1).replace(/\\'/g, "'");
        }
      } catch (_err) {
        extractedToastMsg = toastMsgMatch[1].slice(1, -1);
      }
    }
    const extractedToastType = toastTypeMatch ? toastTypeMatch[1].toLowerCase() : "";

    // The request is in the student's list: FAP saved it, whatever the page says.
    if (applicationRecorded === true) {
      return {
        ok: true,
        reasonType: "SUCCESS",
        message: extractedToastType === "success" && extractedToastMsg ? extractedToastMsg : "Đơn đã có trong mục Xem đơn của FAP."
      };
    }

    // Extract ASP.NET validation summary / alert errors via regex fallback (DOMParser used in browser too).
    const errorMessages = [];
    if (extractedToastType === "error" || extractedToastType === "warning") {
      if (extractedToastMsg) {
        errorMessages.push(extractedToastMsg);
      }
    }

    const validationSummaryMatch = safeHtml.match(
      /<div[^>]*class=["'][^"']*validation-summary-errors[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
    );
    if (validationSummaryMatch) {
      const liMatches = validationSummaryMatch[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi);
      for (const m of liMatches) {
        const cleaned = m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (cleaned) errorMessages.push(cleaned);
      }
    }

    const alertDangerMatches = safeHtml.matchAll(
      /<div[^>]*class=["'][^"']*alert-danger[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi
    );
    for (const m of alertDangerMatches) {
      const cleaned = m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (cleaned) errorMessages.push(cleaned);
    }

    const fieldErrorMatches = safeHtml.matchAll(
      /<span[^>]*class=["'][^"']*field-validation-error[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi
    );
    for (const m of fieldErrorMatches) {
      const cleaned = m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (cleaned) errorMessages.push(cleaned);
    }

    if (errorMessages.length > 0) {
      const combined = Array.from(new Set(errorMessages)).join(" | ");
      if (isFullCapacityMessage(combined) || courseStillOpenAfter === false) {
        return {
          ok: false,
          reasonType: "CLASS_FULL",
          message: `Lớp đã đầy, không thể chuyển! (${combined})`
        };
      }
      return {
        ok: false,
        reasonType: "SERVER_ERROR",
        message: combined
      };
    }

    if (extractedToastType === "success") {
      return {
        ok: true,
        reasonType: "SUCCESS",
        message: extractedToastMsg
      };
    }

    if (isErrorPage(finalPathname, safeHtml)) {
      return {
        ok: false,
        reasonType: "SERVER_ERROR",
        message: "FAP chuyển tới trang báo lỗi. Hãy mở mục Xem đơn để kiểm tra trước khi gửi lại."
      };
    }

    const stayedOnCreatePage = finalPathname.includes("/application/create");
    // Only a redirect back into the application area counts as "saved"; landing
    // anywhere else (home page, an unknown page) proves nothing either way.
    if (
      redirected &&
      !stayedOnCreatePage &&
      SUCCESS_PATH.test(finalPathname) &&
      status >= 200 &&
      status < 400
    ) {
      return {
        ok: true,
        reasonType: "SUCCESS",
        message: extractedToastMsg
      };
    }

    if (stayedOnCreatePage && status < 400) {
      // FAP also goes back to the form after a saved request; without the request list
      // there is no telling.
      if (applicationRecorded === undefined) {
        return {
          ok: false,
          reasonType: "UNCONFIRMED",
          message:
            "FAP quay lại trang tạo đơn và không đọc được mục Xem đơn để kiểm tra. Hãy mở Xem đơn trên FAP trước khi gửi lại."
        };
      }
      if (courseStillOpenAfter === false) {
        return {
          ok: false,
          reasonType: "CLASS_FULL",
          message: "Lớp vừa đầy ngay lúc gửi đơn — không thể chuyển!"
        };
      }
      return {
        ok: false,
        reasonType: "STAYED_ON_FORM",
        message:
          extractedToastMsg ||
          "Hệ thống chưa ghi nhận chuyển lớp (trang tạo đơn không chuyển tiếp). Hãy kiểm tra lại mục Xem đơn hoặc điều kiện môn học."
      };
    }

    if (status >= 200 && status < 400) {
      return {
        ok: false,
        reasonType: "UNCONFIRMED",
        message:
          extractedToastMsg ||
          "FAP không xác nhận rõ đơn đã được lưu. Hãy mở mục Xem đơn để kiểm tra trước khi gửi lại."
      };
    }

    return {
      ok: false,
      reasonType: "HTTP_ERROR",
      message: `Lỗi phản hồi từ FAP (HTTP ${status}).`
    };
  }

  return {
    DAYS_ORDER,
    DEFAULT_SLOT_TIMES,
    normalizeDayToken,
    extractShortClassName,
    extractSubjectCode,
    parseScheduleDescription,
    isCourseOfTerm,
    pruneKnownCourses,
    decodeHtmlEntities,
    parseCourseLabel,
    parseMyCoursesHtml,
    findClassListRow,
    classDateSpan,
    formatDateSpan,
    isoFromDmy,
    overlapInfo,
    parseAttendanceSessionsHtml,
    sessionSpan,
    weekdayOfIso,
    withMeetingDates,
    foldText,
    mentionsSubject,
    parseClassListHtml,
    applicationVerdict,
    classifyApplicationStatus,
    isTransferApplication,
    matchSentApplications,
    parseApplicationsHtml,
    parseFapDateTime,
    chooseDefaultTerm,
    parseTermDates,
    planTimetableWeeks,
    sessionDate,
    normalizeTimeRange,
    parseWeekTimetableHtml,
    findOpenings,
    formatSessionsSummary,
    classLecturers,
    cellKey,
    formatTime,
    sessionsOverlap,
    sessionPeriod,
    buildWeekAxes,
    rankOptions,
    matchesFilters,
    isFullCapacityMessage,
    analyzeSubmitResponse,
    applicationAdded
  };
});
