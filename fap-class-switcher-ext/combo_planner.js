// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./schedule_parser.js"));
  } else {
    root.FapSwitcherPlanner = factory(root.FapSwitcherCore);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Core) {
  "use strict";

  // Finds the best way to change several subjects at once: one class per subject (or
  // keeping the current one), no two classes at the same time, nothing over the hours
  // that stay fixed. Pure: no DOM, no state, so it runs in node tests.

  /**
   * subjects: [{ subjectId, subjectCode, current: { label, sessions } | null, options: [entry] }]
   *   options are the classes the student may move to (open, with known hours).
   * fixed: sessions that do not move: [{ day, slot, time, code, isClass }]
   *   (isClass false for "busy" hours, which do not count as days at school).
   * accept(sessionsOrEntry): false when a class breaks the student's wishes (day off,
   *   mornings only...). New classes that break them are left out; a kept class that
   *   breaks them only counts against the plan, since keeping costs nothing.
   *
   * Returns { plans, truncated }. A plan: { picks: [{ subjectId, subjectCode, entry, keep,
   * sessions }], violations, studyDays, changes, gaps }, best first.
   */
  function planCombinations({ subjects, fixed = [], accept = () => true, maxPlans = 3, maxNodes = 200000 }) {
    const fixedClassDays = new Set(fixed.filter((s) => s.isClass !== false).map((s) => s.day));

    // Each subject's choices, the fewest first so clashes cut the search early.
    const slots = (subjects || [])
      .map((subj) => {
        const choices = [];
        const currentSessions = subj.current ? subj.current.sessions || [] : [];
        choices.push({
          subjectId: subj.subjectId,
          subjectCode: subj.subjectCode,
          entry: null,
          keep: true,
          label: subj.current ? subj.current.label || "" : "",
          sessions: currentSessions,
          violation: currentSessions.length > 0 && !accept({ sessions: currentSessions }) ? 1 : 0
        });
        for (const entry of subj.options || []) {
          if (!entry.sessions || entry.sessions.length === 0) continue;
          if (subj.current && sameClass(subj.current, entry)) continue;
          if (!accept(entry)) continue;
          choices.push({
            subjectId: subj.subjectId,
            subjectCode: subj.subjectCode,
            entry,
            keep: false,
            label: entry.classShortName,
            sessions: entry.sessions,
            violation: 0
          });
        }
        // Hours that never move are checked once here, not at every step of the search.
        return choices.filter((c) => !c.sessions.some((x) => fixed.some((y) => Core.sessionsOverlap(x, y))));
      })
      .sort((a, b) => a.length - b.length);

    const best = [];
    let nodes = 0;
    let truncated = false;
    const picked = [];
    const placed = [];

    const worse = (a, b) =>
      a.violations - b.violations || a.studyDays - b.studyDays || a.changes - b.changes || a.gaps - b.gaps;

    function daysOf(extra) {
      const days = new Set(fixedClassDays);
      for (const p of extra) for (const s of p.sessions) days.add(s.day);
      return days.size;
    }

    function offer(plan) {
      best.push(plan);
      best.sort(worse);
      if (best.length > maxPlans) best.pop();
    }

    function search(i, violations) {
      nodes += 1;
      if (nodes > maxNodes) {
        truncated = true;
        return;
      }
      // Days and violations only grow deeper down: stop when this branch cannot beat the list.
      if (best.length === maxPlans) {
        const worst = best[best.length - 1];
        const days = daysOf(picked);
        if (violations > worst.violations || (violations === worst.violations && days > worst.studyDays)) return;
      }
      if (i === slots.length) {
        const picks = picked.map((p) => ({ ...p }));
        offer({
          picks,
          violations,
          studyDays: daysOf(picks),
          changes: picks.filter((p) => !p.keep).length,
          gaps: countGaps([...fixed.filter((s) => s.isClass !== false), ...picks.flatMap((p) => p.sessions)])
        });
        return;
      }
      for (const choice of slots[i]) {
        if (choice.sessions.some((s) => placed.some((x) => Core.sessionsOverlap(s, x)))) continue;
        picked.push(choice);
        placed.push(...choice.sessions);
        search(i + 1, violations + choice.violation);
        placed.length -= choice.sessions.length;
        picked.pop();
        if (truncated) return;
      }
    }

    search(0, 0);
    return { plans: best, truncated };
  }

  function sameClass(current, entry) {
    const a = String(current.label || "").trim().toLowerCase();
    return (current.courseId && String(current.courseId) === String(entry.courseId)) ||
      (a !== "" && a === String(entry.classShortName || "").trim().toLowerCase());
  }

  /** Empty slots between a day's first and last class, summed over the week. */
  function countGaps(sessions) {
    const byDay = new Map();
    for (const s of sessions) {
      if (!byDay.has(s.day)) byDay.set(s.day, new Set());
      byDay.get(s.day).add(s.slot);
    }
    let gaps = 0;
    for (const slotsOfDay of byDay.values()) {
      const list = Array.from(slotsOfDay).sort((a, b) => a - b);
      gaps += list[list.length - 1] - list[0] + 1 - list.length;
    }
    return gaps;
  }

  return { countGaps, planCombinations };
});
