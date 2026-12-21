// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function (App) {
  "use strict";

  // The panel. Three areas, left to right: which subject, what my week looks like, which
  // class to move to. Only "Gửi đơn" (or "Chuyển" with asking turned off) talks to FAP.

  const Core = globalThis.FapSwitcherCore;
  const { CROSS_CLASS_CHANGE_PATH } = App.api;
  const { BUSY_CODE, BUSY_ID, DEFAULT_REASON, STORAGE_KEYS, emit, myClasses, saveMyClass, setNotice, state, storageSet } = App.store;
  const { activeSubject, classListInfo, currentStudyDays, enrolledCourse, isEnrolledIn, isMyClass, isPending, latestRequest, plannableSubjects, suggestPlans, optionsForActiveSubject, sameText, weekSessions } = App.rules;
  const { AUTO_REFRESH_CHOICES, ensureClassList, nextAutoRefreshDelaySec, requestSummary, scanAllTransferableClasses, setAutoRefresh, submitTransfer } = App.scanner;

  // Lecturer names on a class card before the rest fold into "+N".
  const LECTURERS_SHOWN = 2;

  let shadowRoot = null;
  let host = null;

  let ui = null;

  // True while the panel sits inside FAP's transfer page (see embedIn). It then stays
  // open there, and full screen is a step up that closes back into the page.
  let inlineHome = false;

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "color") el.style.setProperty("--c", value);
      else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
      else if (value === true) el.setAttribute(key, "");
      else el.setAttribute(key, value);
    }
    el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return el;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";

  /** A small calendar with a tick, drawn with the text colour. */
  function calendarIcon() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const paths = [
      "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
      "M8 3v4M16 3v4M4 10h16",
      "M9 15l2 2 4-4"
    ];
    for (const d of paths) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "2");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      svg.appendChild(path);
    }
    return svg;
  }

  function subjectName(subj) {
    return subj.subjectLabel
      .replace(subj.subjectCode, "")
      .replace(/^[\s\-–—:(]+|[\s)]+$/g, "");
  }

  function cellText(key) {
    const [day, slot] = key.split("-");
    return `${day} slot ${slot}`;
  }

  // ---- actions ----

  function selectSubject(id) {
    state.planner = null;
    state.activeSubjectId = id;
    state.selectedKey = null;
    state.confirmKey = null;
    state.filters.cell = null;
    state.filters.query = "";
    ui.search.value = "";
    render();
  }

  function selectOption(key) {
    state.selectedKey = state.selectedKey === key ? null : key;
    state.confirmKey = null;
    render();
    revealSelected();
  }

  function requestTransfer(option) {
    const { entry, clashes } = option;
    state.selectedKey = entry.uniqueKey;
    if (state.confirmBeforeSubmit || clashes.length > 0) {
      state.confirmKey = entry.uniqueKey;
      render();
      revealSelected();
      const box = shadowRoot.querySelector(".option.on .option-more");
      if (box) box.focus({ preventScroll: true });
      return;
    }
    submitTransfer(entry);
  }

  function revealSelected() {
    const card = shadowRoot.querySelector(".option.on");
    if (card) card.scrollIntoView({ block: "nearest" });
  }

  function startDraft(id, code) {
    const mine = myClasses()[id];
    state.draft = {
      id,
      code,
      label: mine ? mine.label : "",
      cells: new Set(mine ? mine.sessions.map((s) => Core.cellKey(s.day, s.slot)) : [])
    };
    state.selectedKey = null;
    state.confirmKey = null;
    render();
    ui.week.scrollIntoView({ block: "nearest" });
  }

  function endDraft(save) {
    const draft = state.draft;
    state.draft = null;
    if (save) {
      const sessions = Array.from(draft.cells, (key) => {
        const [day, slot] = key.split("-");
        return { day, slot: Number(slot), time: "", room: "", lecturer: "" };
      });
      saveMyClass(
        draft.id,
        sessions.length > 0
          ? { code: draft.code, label: draft.label.trim(), courseId: null, sessions, source: "manual" }
          : null
      );
    }
    render();
  }

  function resetFilters() {
    Object.assign(state.filters, {
      period: "all",
      daysOff: new Set(),
      hideClash: false,
      hideFull: false,
      query: "",
      cell: null
    });
    ui.search.value = "";
    storageSet({ [STORAGE_KEYS.showFullHistory]: true });
    render();
  }

  // ---- building the shell (once) ----

  function ensureUi() {
    if (ui) return;

    host = document.createElement("div");
    host.id = "fap-quick-class-switcher-host";
    document.body.appendChild(host);
    shadowRoot = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = globalThis.FapSwitcherStyles;

    ui = {};
    ui.launcher = h("button", { type: "button", class: "launcher", onclick: openPanel }, calendarIcon(), "Đổi lớp");

    ui.term = h("select", {
      class: "field",
      "aria-label": "Học kỳ",
      onchange: (e) => {
        state.selectedTermId = e.target.value;
        state.savedTermId = e.target.value;
        storageSet({ [STORAGE_KEYS.lastTerm]: { termId: e.target.value, at: Date.now() } });
        // Old classes must not stay clickable under the new term.
        state.courseEntries = [];
        state.lastScanTime = null;
        state.scanWarning = "";
        state.selectedKey = null;
        state.confirmKey = null;
        state.draft = null;
        state.filters.cell = null;
        scanAllTransferableClasses();
      }
    });
    ui.updated = h("span", { class: "updated", role: "status" });
    ui.reload = h(
      "button",
      { type: "button", class: "btn", onclick: () => scanAllTransferableClasses() },
      "Tải lại"
    );
    ui.settingsBtn = h(
      "button",
      { type: "button", class: "btn", "aria-expanded": "false", onclick: () => toggleSettings() },
      "Tùy chọn"
    );
    ui.settings = h("div", { class: "settings", hidden: true });
    // "Đóng", or "Toàn màn hình" / "Thu nhỏ" when the panel lives in FAP's page (renderTop).
    ui.closeBtn = h("button", { type: "button", class: "btn", onclick: () => (isModal() ? closePanel() : openPanel()) }, "Đóng");

    ui.notices = h("div", { role: "status", "aria-live": "polite" });
    ui.subjects = h("nav", { class: "subjects", "aria-label": "Môn học" });
    ui.week = h("section", { class: "week", "aria-label": "Lịch tuần" });
    ui.optionsHead = h("div", { class: "options-head" });
    ui.search = h("input", {
      type: "search",
      class: "field",
      placeholder: "Tìm tên lớp, phòng, giảng viên",
      "aria-label": "Tìm lớp",
      oninput: (e) => {
        state.filters.query = e.target.value;
        renderWeek();
        renderOptions();
      }
    });
    ui.filters = h("div", { class: "filters" });
    ui.list = h("div", { class: "list" });

    ui.panel = h(
      "dialog",
      { class: "panel", "aria-label": "Đổi lớp" },
      h(
        "header",
        { class: "top" },
        h("div", { class: "brand" }, h("span", { class: "brand-mark" }, calendarIcon()), h("h2", {}, "Đổi lớp")),
        ui.term,
        ui.updated,
        ui.reload,
        ui.settingsBtn,
        ui.closeBtn,
        ui.settings
      ),
      ui.notices,
      h(
        "div",
        { class: "body" },
        ui.subjects,
        ui.week,
        h(
          "section",
          { class: "options", "aria-label": "Lớp có thể chuyển" },
          ui.optionsHead,
          h("div", { class: "options-search" }, ui.search),
          ui.filters,
          ui.list
        )
      )
    );

    // Esc steps back one level at a time before it closes the panel.
    ui.panel.addEventListener("cancel", (e) => {
      if (!ui.settings.hidden) {
        e.preventDefault();
        toggleSettings(false);
      } else if (state.confirmKey) {
        e.preventDefault();
        state.confirmKey = null;
        render();
      } else if (state.draft) {
        e.preventDefault();
        endDraft(false);
      }
    });
    ui.panel.addEventListener("click", (e) => {
      if (ui.settings.hidden) return;
      const path = e.composedPath();
      if (!path.includes(ui.settings) && !path.includes(ui.settingsBtn)) toggleSettings(false);
    });
    // Fires after the dialog closed (Esc or a button). Leaving full screen while the panel
    // lives in FAP's page puts it back there. The event comes late: when the panel was
    // reopened meanwhile (inline -> full screen), there is nothing to do.
    ui.panel.addEventListener("close", () => {
      if (ui.panel.open) return;
      if (inlineHome) {
        showInline();
        render();
      } else {
        state.isOpen = false;
      }
    });

    shadowRoot.append(style, ui.launcher, ui.panel);
  }

  function toggleSettings(force) {
    const open = typeof force === "boolean" ? force : ui.settings.hidden;
    ui.settings.hidden = !open;
    ui.settingsBtn.setAttribute("aria-expanded", String(open));
    if (open) buildSettings();
  }

  function buildSettings() {
    const reason = h("textarea", {
      class: "field",
      oninput: (e) => {
        state.reasonText = e.target.value;
      },
      onchange: () => storageSet({ [STORAGE_KEYS.reason]: state.reasonText })
    });
    reason.value = state.reasonText;

    const confirmBox = h("input", {
      type: "checkbox",
      onchange: (e) => {
        state.confirmBeforeSubmit = e.target.checked;
        storageSet({ [STORAGE_KEYS.confirmBeforeSubmit]: state.confirmBeforeSubmit });
      }
    });
    confirmBox.checked = state.confirmBeforeSubmit;

    const auto = h(
      "select",
      {
        class: "field",
        onchange: (e) => {
          setAutoRefresh(Number(e.target.value));
          renderTop();
        }
      },
      AUTO_REFRESH_CHOICES.map((sec) =>
        h(
          "option",
          { value: String(sec), selected: state.autoRefreshSec === sec },
          sec === 0 ? "Không tự tải lại" : `Mỗi ${sec} giây`
        )
      )
    );

    const alertBox = h("input", {
      type: "checkbox",
      onchange: (e) => {
        state.alertOpenings = e.target.checked;
        storageSet({ [STORAGE_KEYS.alertOpenings]: state.alertOpenings });
      }
    });
    alertBox.checked = state.alertOpenings;
    const desktopBox = h("input", {
      type: "checkbox",
      onchange: (e) => {
        state.desktopNotify = e.target.checked;
        storageSet({ [STORAGE_KEYS.desktopNotify]: state.desktopNotify });
      }
    });
    desktopBox.checked = state.desktopNotify;
    const embedBox = h("input", {
      type: "checkbox",
      onchange: (e) => {
        state.embedOnForm = e.target.checked;
        storageSet({ [STORAGE_KEYS.embedOnForm]: state.embedOnForm });
        emit("embedChanged");
      }
    });
    embedBox.checked = state.embedOnForm;

    ui.log = h("div", { class: "log" });
    ui.settings.replaceChildren(
      h("label", { class: "row" }, h("span", {}, "Lý do ghi trong đơn"), reason),
      h(
        "div",
        { class: "row" },
        h("label", { class: "check" }, confirmBox, "Hỏi lại trước khi gửi đơn"),
        h(
          "p",
          { class: "hint" },
          "Tắt đi thì bấm Chuyển là gửi đơn ngay, hợp lúc phải giành chỗ. Lớp trùng lịch vẫn luôn được hỏi lại."
        )
      ),
      h(
        "div",
        { class: "row" },
        h("label", { class: "check" }, embedBox, "Hiện bảng ngay trên trang Xin chuyển lớp của FAP"),
        h(
          "p",
          { class: "hint" },
          "Tắt đi thì trang đó chỉ còn form của FAP; mở bảng bằng nút Đổi lớp ở góc màn hình."
        )
      ),
      h(
        "div",
        { class: "row" },
        h("label", { class: "check" }, alertBox, "Báo khi lớp vừa có chỗ"),
        h("label", { class: "check" }, desktopBox, "Hiện thông báo trên máy tính (khi bạn không xem tab FAP)"),
        h(
          "p",
          { class: "hint" },
          "Cần bật Tự tải lại. Khi bật, extension vẫn kiểm tra lúc bảng đóng hoặc tab bị ẩn; thấy lớp đang hết chỗ mở lại thì tab FAP nháy tiêu đề và phát một tiếng ngắn."
        )
      ),
      h(
        "div",
        { class: "row" },
        h("label", { class: "row" }, h("span", {}, "Tự tải lại danh sách lớp"), auto),
        h(
          "p",
          { class: "hint" },
          "Chỉ tải khi bảng đang mở và tab đang hiện. Gặp lỗi thì chờ lâu dần, tối đa 10 phút, để FAP không chặn."
        )
      ),
      h(
        "div",
        { class: "row" },
        h(
          "button",
          {
            type: "button",
            class: "link",
            onclick: async () => {
              state.knownCoursesByTerm = {};
              await storageSet({ [STORAGE_KEYS.knownCoursesByTerm]: {} });
              scanAllTransferableClasses();
            }
          },
          "Xóa danh sách lớp không còn mở đã lưu"
        ),
        h(
          "p",
          { class: "hint" },
          "FAP chỉ trả về lớp còn chỗ. Lớp \u201cKhông còn mở\u201d là lớp từng còn chỗ ở lần tải trước mà nay không thấy nữa: đã đầy, bị đóng, hoặc là lớp bạn đang học. Lớp không thấy lại sau 30 ngày sẽ tự bị xóa."
        )
      ),
      h("div", { class: "row" }, h("span", {}, "Nhật ký"), ui.log)
    );
    renderLog();
  }

  function renderLog() {
    if (!ui.log || ui.settings.hidden) return;
    ui.log.replaceChildren(
      ...(state.logs.length > 0
        ? state.logs.map((l) => h("div", { class: l.level }, `${l.ts}  ${l.text}`))
        : ["Chưa có gì."])
    );
  }

  // ---- rendering ----

  /** Redraws the panel but keeps keyboard focus and scroll positions. */
  function render() {
    if (state.focusSubjectCode && !state.isScanning) queueMicrotask(applyFocus);
    ensureUi();
    if (!state.isOpen) return;

    const focused = shadowRoot.activeElement;
    const focusKey = focused ? focused.dataset.fk : null;
    const caret = focused && focused.tagName === "INPUT" ? focused.selectionStart : null;
    const scrollers = [ui.subjects, ui.week, ui.list].map((el) => [el, el.scrollTop, el.scrollLeft]);

    renderTop();
    renderNotice();
    renderSubjects();
    renderWeek();
    renderOptions();
    renderLog();

    for (const [el, top, left] of scrollers) {
      el.scrollTop = top;
      el.scrollLeft = left;
    }
    if (focusKey && !focused.isConnected) {
      const again = shadowRoot.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`);
      if (again) {
        again.focus({ preventScroll: true });
        if (caret !== null && again.tagName === "INPUT") again.setSelectionRange(caret, caret);
      }
    }
  }

  function renderTop() {
    const signature = JSON.stringify(state.terms.map((t) => [t.value, t.label]));
    if (ui.term.dataset.signature !== signature) {
      ui.term.dataset.signature = signature;
      ui.term.replaceChildren(
        ...(state.terms.length > 0
          ? state.terms.map((t) => h("option", { value: String(t.value) }, String(t.label)))
          : [h("option", { value: "" }, "Học kỳ")])
      );
    }
    ui.term.value = state.selectedTermId;
    ui.term.disabled = state.isSubmitting || state.terms.length === 0;
    ui.reload.disabled = state.isScanning || state.isSubmitting;

    let text = "";
    if (state.isSubmitting) text = "Đang gửi đơn…";
    else if (state.isScanning) text = "Đang tải danh sách lớp…";
    else if (state.lastScanTime) {
      text = `Cập nhật lúc ${state.lastScanTime.toLocaleTimeString("vi-VN", { hour12: false })}`;
      if (state.autoRefreshSec > 0) {
        text +=
          state.autoRefreshFailures > 0
            ? `, lỗi nên chờ ${nextAutoRefreshDelaySec()} giây mới tải lại`
            : `, tự tải lại mỗi ${state.autoRefreshSec} giây`;
      }
    }
    if (ui.updated.textContent !== text) ui.updated.textContent = text;

    const modal = isModal();
    const closeText = !inlineHome ? "Đóng" : modal ? "Thu nhỏ" : "Toàn màn hình";
    if (ui.closeBtn.textContent !== closeText) ui.closeBtn.textContent = closeText;
    ui.closeBtn.classList.toggle("solid", inlineHome && !modal);
    ui.closeBtn.title = inlineHome ? (modal ? "Đưa bảng về trong trang FAP (Esc)" : "Mở bảng phủ toàn màn hình") : "Đóng bảng (Esc)";
  }

  function renderNotice() {
    const row = (notice, onHide) =>
      h(
        "div",
        { class: `notice ${notice.type}` },
        h("p", {}, h("b", {}, notice.title), notice.detail || ""),
        h(
          "button",
          {
            type: "button",
            class: "link",
            onclick: () => {
              onHide();
              render();
            }
          },
          "Ẩn"
        )
      );

    const rows = [];
    if (state.scanError) {
      const notice = { type: "error", title: "Không tải được danh sách lớp.", detail: state.scanError };
      rows.push(row(notice, () => (state.scanError = "")));
    }
    if (state.scanWarning && !state.scanError) {
      const notice = { type: "warning", title: "Tải thiếu một số môn.", detail: state.scanWarning };
      rows.push(row(notice, () => (state.scanWarning = "")));
    }
    if (state.notice) rows.push(row(state.notice, () => (state.notice = null)));
    ui.notices.replaceChildren(...rows);
  }

  function renderSubjects() {
    const mineById = myClasses();
    const listed = new Set(state.subjects.map((s) => s.subjectId));

    const rows = state.subjects.map((subj) => {
      const open = state.courseEntries.filter((e) => e.subjectId === subj.subjectId && !e.isFull);
      return subjectRow({
        id: subj.subjectId,
        code: subj.subjectCode,
        name: subjectName(subj),
        color: subj.accent,
        side: state.lastScanTime ? `${open.length} lớp còn chỗ` : "",
        pending: state.courseEntries.some((e) => e.subjectId === subj.subjectId && isPending(e)),
        fapCourse: enrolledCourse(subj.subjectCode),
        onPick: () => selectSubject(subj.subjectId)
      });
    });

    // Saved earlier this term, but FAP no longer lets the student move out of it.
    for (const [id, mine] of Object.entries(mineById)) {
      if (id === BUSY_ID || listed.has(id) || !state.lastScanTime) continue;
      rows.push(
        subjectRow({
          id,
          code: mine.code,
          name: "FAP không còn cho chuyển môn này",
          color: "var(--ink-soft)",
          onPick: () => startDraft(id, mine.code)
        })
      );
    }

    if (state.selectedTermId) {
      rows.push(
        subjectRow({
          id: BUSY_ID,
          code: "Giờ bận khác",
          name: "Đi làm, môn không có trong danh sách",
          color: "var(--ink-soft)",
          emptyText: "Chưa đánh dấu giờ nào",
          onPick: () => startDraft(BUSY_ID, BUSY_CODE)
        })
      );
    }

    ui.subjects.replaceChildren(
      h(
        "div",
        { class: "area-title-row" },
        h("p", { class: "area-title" }, "Môn của bạn"),
        plannableSubjects().length > 1 &&
          !state.draft &&
          h(
            "button",
            { type: "button", class: "link", "data-fk": "planner-open", onclick: openPlanner },
            "Gợi ý đổi nhiều môn"
          )
      ),
      h("div", { class: "subject-list" }, rows)
    );
  }

  function subjectRow({ id, code, name, color, side, pending, fapCourse, emptyText, onPick }) {
    const mine = myClasses()[id];
    const isOn = state.draft ? state.draft.id === id : state.activeSubjectId === id;
    const canSwitch = state.subjects.some((s) => s.subjectId === id);

    let now = emptyText || "Chưa đặt lịch hiện tại";
    if (mine) {
      const when = Core.formatSessionsSummary(mine.sessions);
      now = mine.label ? `${mine.label}: ${when}` : when;
      if (pending && !latestRequest(id)) now += " (đã gửi đơn, chờ FAP cập nhật)";
    }
    // The answer to the last request sent from here, as FAP's list shows it. A granted
    // request only matters for a few days; after that the class itself says it.
    const request = latestRequest(id);
    const stale = request && request.verdict === "approved" && Date.now() - request.at > 7 * 24 * 60 * 60 * 1000;
    const requestLine = request && !stale ? requestSummary(request) : "";
    // What FAP itself says, when it differs from (or fills in for) the saved class.
    if (fapCourse && fapCourse.group && !(mine && sameText(mine.label, fapCourse.group))) {
      now = mine ? `${now}. FAP ghi bạn đang học ${fapCourse.group}` : `Đang học ${fapCourse.group} (theo FAP), chưa có lịch`;
    }

    return h(
      "div",
      { class: `subject${isOn ? " on" : ""}`, color },
      h(
        "button",
        {
          type: "button",
          class: "subject-main",
          "data-fk": `subject-${id}`,
          "aria-pressed": String(isOn),
          disabled: Boolean(state.draft) || state.isSubmitting,
          onclick: onPick
        },
        h(
          "span",
          { class: "subject-head" },
          h("span", { class: "swatch" }),
          h("span", { class: "subject-code" }, code),
          side && h("span", { class: "subject-open" }, side)
        ),
        h("span", { class: "subject-name" }, name),
        h("span", { class: `subject-now${mine ? "" : " none"}` }, now),
        requestLine && h("span", { class: `subject-request ${request.verdict || "waiting"}` }, requestLine)
      ),
      canSwitch &&
        isOn &&
        !state.draft &&
        h(
          "button",
          {
            type: "button",
            class: "link",
            "data-fk": `edit-${id}`,
            onclick: () => startDraft(id, code)
          },
          mine ? "Sửa lịch hiện tại" : "Đặt lịch hiện tại"
        )
    );
  }

  function weekAxes() {
    return Core.buildWeekAxes([
      ...weekSessions(null),
      ...state.courseEntries.flatMap((e) => e.sessions)
    ]);
  }

  function renderWeek() {
    const axes = weekAxes();
    const subj = activeSubject();
    const draft = state.draft;

    const previewKey = state.hoverKey || state.selectedKey;
    const preview = draft ? null : state.courseEntries.find((e) => e.uniqueKey === previewKey) || null;

    // How many open classes of this subject meet in each cell, under the current filters.
    const counts = new Map();
    if (subj && !draft) {
      for (const option of optionsForActiveSubject()) {
        if (option.entry.isFull) continue;
        if (!Core.matchesFilters(option, { ...state.filters, cell: null })) continue;
        for (const s of option.entry.sessions) {
          const key = Core.cellKey(s.day, s.slot);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
      }
    }

    const mineSessions = weekSessions(draft ? draft.id : null);
    const colorOf = (id) => {
      const found = state.subjects.find((s) => s.subjectId === id);
      return found ? found.accent : "var(--ink-soft)";
    };

    const bodyRows = axes.slots.map((slot) =>
      h(
        "tr",
        {},
        h("th", { scope: "row" }, `Slot ${slot}`, h("small", {}, axes.slotTimes[slot] || "")),
        axes.days.map((day) => {
          const key = Core.cellKey(day, slot);
          const here = mineSessions.filter((s) => s.day === day && s.slot === slot);
          const incoming = preview
            ? preview.sessions.find((s) => s.day === day && s.slot === slot)
            : null;
          const clash =
            incoming &&
            mineSessions.some((s) => s.id !== preview.subjectId && Core.sessionsOverlap(s, incoming));
          // Only worth the space when it differs from the time in the row label.
          const oddTime = (s) => {
            const time = Core.formatTime(s.time);
            return time && time !== axes.slotTimes[slot] ? h("span", {}, time) : null;
          };

          const blocks = here.map((s) =>
            h(
              "div",
              {
                class: `block${preview && s.id === preview.subjectId ? " leaving" : ""}`,
                color: colorOf(s.id),
                title: [s.code, s.label, s.room].filter(Boolean).join(", ")
              },
              h("b", {}, s.code),
              s.label && h("span", {}, s.label),
              oddTime(s),
              s.room && h("span", {}, s.room)
            )
          );
          if (incoming) {
            blocks.push(
              h(
                "div",
                { class: `block incoming${clash ? " clash" : ""}` },
                h("b", {}, preview.subjectCode),
                h("span", {}, preview.classShortName),
                oddTime(incoming),
                clash ? h("span", {}, "Trùng giờ") : incoming.room && h("span", {}, incoming.room)
              )
            );
          }

          let action = null;
          if (draft) {
            const on = draft.cells.has(key);
            action = h(
              "button",
              {
                type: "button",
                class: `pick${on ? " on" : ""}`,
                "data-fk": `pick-${key}`,
                "aria-pressed": String(on),
                "aria-label": `${cellText(key)}${on ? ", đang chọn" : ""}`,
                onclick: () => {
                  if (on) draft.cells.delete(key);
                  else draft.cells.add(key);
                  render();
                }
              },
              on ? draft.code : "Chọn"
            );
          } else if (counts.has(key)) {
            const on = state.filters.cell === key;
            action = h(
              "button",
              {
                type: "button",
                class: `count${on ? " on" : ""}`,
                "data-fk": `count-${key}`,
                "aria-pressed": String(on),
                "aria-label": `${counts.get(key)} lớp ${subj.subjectCode} học ${cellText(key)}`,
                onclick: () => {
                  state.filters.cell = on ? null : key;
                  render();
                }
              },
              `${counts.get(key)} lớp`
            );
          }
          return h("td", {}, h("div", { class: "cell" }, blocks, action));
        })
      )
    );

    ui.week.replaceChildren(
      draft ? draftHead(draft) : weekHead(subj, preview),
      h(
        "table",
        {},
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", { class: "slot-col" }, ""),
            axes.days.map((d) => h("th", { scope: "col" }, d))
          )
        ),
        h("tbody", {}, bodyRows)
      )
    );
  }

  function weekHead(subj, preview) {
    let hint = "Bấm số lớp trong một ô để chỉ xem các lớp học vào giờ đó.";
    let button = null;
    if (preview) {
      hint = `Đang xem thử ${preview.subjectCode} lớp ${preview.classShortName}.`;
    } else if (subj && !myClasses()[subj.subjectId]) {
      hint = `Đặt lịch ${subj.subjectCode} bạn đang học để thấy lịch cũ và mới cạnh nhau, và để các môn khác biết giờ nào bị trùng.`;
      button = h(
        "button",
        {
          type: "button",
          class: "btn",
          "data-fk": "week-edit",
          onclick: () => startDraft(subj.subjectId, subj.subjectCode)
        },
        "Đặt lịch hiện tại"
      );
    }
    return h(
      "div",
      { class: "week-head" },
      h("h3", {}, "Tuần của bạn"),
      h("p", {}, hint),
      button
    );
  }

  function draftHead(draft) {
    const isBusy = draft.id === BUSY_ID;
    const label = h("input", {
      type: "text",
      class: "field",
      placeholder: "Tên lớp",
      "aria-label": "Tên lớp hiện tại",
      "data-fk": "draft-label",
      oninput: (e) => {
        draft.label = e.target.value;
      }
    });
    label.value = draft.label;
    return h(
      "div",
      { class: "week-head editing" },
      h("h3", {}, isBusy ? "Giờ bận khác" : `Lịch ${draft.code} hiện tại`),
      h("p", {}, isBusy ? "Bấm các ô bạn không thể đi học." : "Bấm các ô bạn đang học môn này."),
      !isBusy && label,
      h(
        "button",
        { type: "button", class: "btn primary", "data-fk": "draft-save", onclick: () => endDraft(true) },
        "Lưu lịch"
      ),
      h(
        "button",
        { type: "button", class: "btn", "data-fk": "draft-cancel", onclick: () => endDraft(false) },
        "Hủy"
      )
    );
  }

  // ---- several subjects at once ----

  function openPlanner() {
    state.planner = { subjectIds: new Set(plannableSubjects().map((s) => s.subjectId)), result: null, signature: "" };
    state.selectedKey = null;
    render();
  }

  function closePlanner() {
    state.planner = null;
    render();
  }

  /** What the suggestions depend on: when it changes, old suggestions are marked out of date. */
  function plannerSignature() {
    const p = state.planner;
    return JSON.stringify([
      Array.from(p.subjectIds).sort(),
      state.lastScanTime && state.lastScanTime.getTime(),
      state.filters.period,
      Array.from(state.filters.daysOff).sort(),
      myClasses()
    ]);
  }

  function runPlanner() {
    const p = state.planner;
    p.result = suggestPlans(Array.from(p.subjectIds));
    p.signature = plannerSignature();
    render();
  }

  function pickedLine(pick) {
    if (pick.keep) return h("li", {}, h("b", {}, pick.subjectCode), ` giữ lớp ${pick.label || "hiện tại"}`);
    return h(
      "li",
      {},
      h("b", {}, pick.subjectCode),
      ` sang ${pick.label}: ${Core.formatSessionsSummary(pick.sessions)} `,
      h(
        "button",
        {
          type: "button",
          class: "link",
          onclick: () => {
            state.planner = null;
            selectSubject(pick.subjectId);
            selectOption(pick.entry.uniqueKey);
          }
        },
        "Mở lớp này"
      )
    );
  }

  function planCard(plan, index, today) {
    const facts = [`${plan.studyDays} ngày/tuần`];
    if (plan.studyDays < today) facts[0] += ` (bớt ${today - plan.studyDays})`;
    facts.push(plan.changes === 0 ? "không cần gửi đơn" : `gửi ${plan.changes} đơn`);
    if (plan.gaps > 0 || state.planner.result.baseline.gaps > 0) facts.push(`trống ${plan.gaps} tiết giữa buổi`);
    const baseline = state.planner.result.baseline;
    if (plan.violations < baseline.violations) facts.push("hợp bộ lọc ngày nghỉ, buổi học");
    if (plan.violations > 0) facts.push(`còn ${plan.violations} lớp không hợp bộ lọc`);
    return h(
      "div",
      { class: "card plan" },
      h("p", { class: "plan-title" }, `Phương án ${index + 1}: ${facts.join(", ")}`),
      h("ul", {}, plan.picks.map(pickedLine))
    );
  }

  function renderPlanner() {
    const p = state.planner;
    ui.search.hidden = true;
    const subjects = plannableSubjects();
    const today = currentStudyDays();
    ui.optionsHead.replaceChildren(
      h("h3", {}, "Gợi ý đổi nhiều môn"),
      h("button", { type: "button", class: "link", onclick: closePlanner }, "Quay lại")
    );
    renderFilters(optionsForActiveSubject());

    const picks = h(
      "div",
      { class: "plan-subjects" },
      subjects.map((s) => {
        const box = h("input", {
          type: "checkbox",
          onchange: (e) => {
            if (e.target.checked) p.subjectIds.add(s.subjectId);
            else p.subjectIds.delete(s.subjectId);
            render();
          }
        });
        box.checked = p.subjectIds.has(s.subjectId);
        return h("label", { class: "check" }, box, s.subjectCode);
      })
    );

    const parts = [
      h("p", { class: "hint" }, `Chọn các môn muốn tính cùng lúc. Các môn khác, giờ bận và bộ lọc (buổi, ngày nghỉ) ở trên được giữ nguyên. Hiện bạn lên trường ${today} ngày/tuần.`),
      picks,
      h(
        "button",
        { type: "button", class: "btn primary", "data-fk": "planner-run", disabled: p.subjectIds.size === 0, onclick: runPlanner },
        p.result ? "Tìm lại" : "Tìm tổ hợp"
      )
    ];
    if (p.result) {
      if (p.signature !== plannerSignature()) {
        parts.push(h("p", { class: "hint" }, "Dữ liệu hoặc bộ lọc đã đổi từ lần tìm trước. Bấm Tìm lại."));
      }
      if (p.result.truncated) {
        parts.push(h("p", { class: "hint" }, "Có quá nhiều cách kết hợp nên đã dừng sớm; kết quả có thể chưa tốt nhất. Bỏ bớt môn để tìm kỹ hơn."));
      }
      const useful = p.result.plans;
      if (useful.length === 0) {
        parts.push(
          h(
            "div",
            { class: "empty" },
            h("p", {}, "Không có cách đổi nào giúp bớt ngày lên trường hay bớt tiết trống mà không trùng lịch, với các môn đã chọn và bộ lọc hiện tại.")
          )
        );
      } else {
        parts.push(...useful.map((plan, i) => planCard(plan, i, today)));
        parts.push(h("p", { class: "hint" }, "Mỗi lớp vẫn gửi đơn riêng qua nút Mở lớp này, để bạn xem lại trước khi gửi."));
      }
    }
    ui.list.replaceChildren(...parts);
  }

  function renderOptions() {
    if (state.planner) {
      renderPlanner();
      return;
    }
    ui.search.hidden = false;
    const subj = activeSubject();
    const all = optionsForActiveSubject();
    const shown = all.filter((o) => Core.matchesFilters(o, state.filters));
    // Counts are read once the class list is in, for the subject on screen only.
    if (state.lastScanTime && !state.isScanning && all.length > 0) ensureClassList(subj);
    state.hoverKey = null;

    ui.optionsHead.replaceChildren(
      h("h3", {}, subj ? `Lớp ${subj.subjectCode}` : "Chọn lớp"),
      all.length > 0 &&
        h("span", { class: "hint" }, shown.length === all.length ? `${all.length} lớp` : `${shown.length}/${all.length} lớp`)
    );
    renderFilters(all);

    if (shown.length > 0) {
      ui.list.replaceChildren(...shown.map(optionCard));
      return;
    }
    ui.list.replaceChildren(emptyState(subj, all));
  }

  function emptyState(subj, all) {
    if (all.length > 0) {
      return h(
        "div",
        { class: "empty" },
        h("p", {}, "Không có lớp nào khớp bộ lọc."),
        h("button", { type: "button", class: "btn", onclick: resetFilters }, "Bỏ hết bộ lọc")
      );
    }
    let text = "Đang tải danh sách lớp…";
    if (!state.isScanning) {
      if (state.scanError) text = "Chưa tải được danh sách lớp. Tải lại trang FAP rồi thử lại.";
      else if (subj) text = `Hiện không có lớp ${subj.subjectCode} nào để chuyển sang.`;
      else text = "FAP không có môn nào cho bạn chuyển lớp lúc này. Cổng đơn có thể đang đóng.";
    }
    return h("div", { class: "empty" }, h("p", {}, text));
  }

  function renderFilters(all) {
    const f = state.filters;
    const { days } = weekAxes();
    const hasEvening = all.some((o) => o.entry.sessions.some((s) => Core.sessionPeriod(s) === "evening"));
    const periods = [
      ["all", "Cả ngày"],
      ["morning", "Sáng"],
      ["afternoon", "Chiều"]
    ];
    if (hasEvening) periods.push(["evening", "Tối"]);

    const chip = (fk, text, on, onclick, label) =>
      h(
        "button",
        {
          type: "button",
          class: "chip",
          "data-fk": fk,
          "aria-pressed": String(on),
          "aria-label": label,
          onclick: () => {
            onclick();
            render();
          }
        },
        text
      );

    const check = (fk, text, key, after) => {
      const box = h("input", {
        type: "checkbox",
        "data-fk": fk,
        onchange: (e) => {
          f[key] = e.target.checked;
          if (after) after();
          render();
        }
      });
      box.checked = f[key];
      return h("label", { class: "check" }, box, text);
    };

    ui.filters.replaceChildren(
      h(
        "div",
        { class: "filter-row" },
        h("span", {}, "Học buổi"),
        h(
          "div",
          { class: "chips" },
          periods.map(([id, text]) => chip(`period-${id}`, text, f.period === id, () => (f.period = id)))
        )
      ),
      h(
        "div",
        { class: "filter-row" },
        h("span", {}, "Muốn nghỉ"),
        h(
          "div",
          { class: "chips" },
          days.map((d) =>
            chip(
              `off-${d}`,
              d,
              f.daysOff.has(d),
              () => (f.daysOff.has(d) ? f.daysOff.delete(d) : f.daysOff.add(d)),
              `Muốn nghỉ ${d}`
            )
          )
        )
      ),
      // Suggestions only follow the day and part-of-day wishes.
      state.planner
        ? ""
        : h(
            "div",
            { class: "filter-row" },
            check("hide-clash", "Ẩn lớp trùng lịch", "hideClash"),
            check("hide-full", "Ẩn lớp không còn mở", "hideFull", () =>
              storageSet({ [STORAGE_KEYS.showFullHistory]: !f.hideFull })
            )
          ),
      f.cell && !state.planner
        ? h(
            "div",
            { class: "filter-row" },
            h("span", {}, `Chỉ lớp học ${cellText(f.cell)}`),
            h(
              "button",
              {
                type: "button",
                class: "link",
                onclick: () => {
                  f.cell = null;
                  render();
                }
              },
              "Xem mọi giờ"
            )
          )
        : ""
    );
  }

  function clashName(clash) {
    return clash.code === BUSY_CODE ? "giờ bận" : clash.code;
  }

  function clashNames(clashes) {
    return Array.from(new Set(clashes.map(clashName)));
  }

  function optionNote(option) {
    const { entry, clashes, studyDays } = option;
    if (isEnrolledIn(entry)) return ["good", "Bạn đang học lớp này (theo FAP)"];
    if (isPending(entry)) return ["good", "Đã gửi đơn, chờ FAP cập nhật"];
    const request = latestRequest(entry.subjectId);
    if (request && request.verdict === "rejected" && sameText(request.classShortName, entry.classShortName)) {
      return ["bad", `Đơn trước bị từ chối${request.note ? `: ${request.note}` : ""}`];
    }
    if (entry.sessions.length === 0) return ["", "FAP chưa ghi thứ và slot của lớp này"];
    if (clashes.length > 0) {
      const sure = clashes.filter((c) => c.certain);
      const shown = sure.length > 0 ? sure : clashes;
      const parts = clashNames(shown).map((name) => {
        const times = shown.filter((c) => clashName(c) === name);
        return `${name} (${Core.formatSessionsSummary(times)})`;
      });
      if (sure.length > 0) return ["bad", `Trùng ${parts.join(", ")}`];
      return ["warn", `Có thể trùng ${parts.join(", ")}: chưa rõ ngày học nên không biết có cùng đợt không`];
    }
    if (weekSessions(entry.subjectId).length === 0) return null;

    // Counting days only means something once every other subject has its hours set.
    const mineById = myClasses();
    if (state.subjects.some((s) => s.subjectId !== entry.subjectId && !mineById[s.subjectId])) {
      return ["", "Không trùng các lịch đã đặt"];
    }

    let text = `Không trùng lịch, đến trường ${studyDays} ngày/tuần`;
    if (myClasses()[entry.subjectId]) {
      const today = new Set(weekSessions(null).filter((s) => s.isClass).map((s) => s.day)).size;
      if (studyDays < today) return ["good", `${text} (bớt ${today - studyDays})`];
      if (studyDays > today) text += ` (thêm ${studyDays - today})`;
    }
    return ["", text];
  }

  function optionCard(option) {
    const { entry } = option;
    const key = entry.uniqueKey;
    const selected = state.selectedKey === key;
    const confirming = state.confirmKey === key;
    const sending = state.submittingCourseKey === key;
    const note = optionNote(option);

    const enrolled = isEnrolledIn(entry);
    let actionText = "Chuyển";
    if (sending) actionText = "Đang gửi…";
    else if (enrolled) actionText = "Lớp của bạn";
    else if (entry.isFull) actionText = "Thử chuyển";
    else if (isPending(entry)) actionText = "Gửi lại";

    const card = h(
      "div",
      { class: `option${selected ? " on" : ""}${entry.isFull ? " full" : ""}` },
      h(
        "button",
        {
          type: "button",
          class: "option-main",
          "data-fk": `option-${key}`,
          "aria-pressed": String(selected),
          onclick: () => selectOption(key)
        },
        h(
          "span",
          { class: "option-name" },
          entry.classShortName,
          sizeBadge(entry),
          entry.isFull && h("small", {}, "Không còn mở")
        ),
        h("span", {}, Core.formatSessionsSummary(entry.sessions)),
        datesLine(entry),
        lecturerLine(entry),
        note && h("span", { class: `option-note ${note[0]}` }, note[1])
      ),
      !confirming &&
        h(
          "button",
          {
            type: "button",
            class: `btn${selected && !entry.isFull ? " primary" : ""}`,
            "data-fk": `go-${key}`,
            "aria-label": enrolled
              ? `${entry.classShortName} là lớp ${entry.subjectCode} bạn đang học`
              : `${actionText} ${entry.subjectCode} sang ${entry.classShortName}`,
            disabled: state.isSubmitting || Boolean(state.draft) || enrolled,
            onclick: () => requestTransfer(option)
          },
          actionText
        ),
      confirming ? confirmBox(option) : selected && detailBox(entry)
    );

    card.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "mouse" || state.draft || state.hoverKey === key) return;
      state.hoverKey = key;
      renderWeek();
    });
    card.addEventListener("pointerleave", () => {
      if (state.hoverKey !== key) return;
      state.hoverKey = null;
      renderWeek();
    });
    return card;
  }

  /** "28 SV" (or "28/35 SV") from FAP's class list; "…" while it loads. */
  function sizeBadge(entry) {
    const { row, loading } = classListInfo(entry);
    if (row && row.studentCount !== null) {
      const text = row.capacity ? `${row.studentCount}/${row.capacity} SV` : `${row.studentCount} SV`;
      const title = row.capacity
        ? `Sĩ số: ${row.studentCount}/${row.capacity} sinh viên (theo FAP)`
        : `Sĩ số: ${row.studentCount} sinh viên (theo FAP)`;
      return h("span", { class: "size", title, "aria-label": title }, text);
    }
    if (loading) return h("span", { class: "size", title: "Đang tải sĩ số", "aria-label": "Đang tải sĩ số" }, "… SV");
    return null;
  }

  /** FAP's own page of the class (who is in it), opened in a new tab. */
  function classPageLink(entry) {
    const { row } = classListInfo(entry);
    if (!row || !row.detailHref) return null;
    return h(
      "a",
      { class: "link", href: row.detailHref, target: "_blank", rel: "noopener" },
      row.studentCount !== null ? `Xem ${row.studentCount} sinh viên của lớp trên FAP` : "Xem danh sách lớp trên FAP"
    );
  }

  /** "Học 05/01 – 23/02" when the class's dates are known. */
  function datesLine(entry) {
    const span = Core.classDateSpan(entry.sessions);
    return span ? h("span", { class: "option-dates" }, `Học ${Core.formatDateSpan(span)}`) : null;
  }

  /** "GV AnhNT", "GV AnhNT, HoaPT +1"; nothing when FAP names no lecturer. */
  function lecturerLine(entry) {
    const names = Core.classLecturers(entry.sessions);
    if (names.length === 0) return null;
    const hidden = names.length - LECTURERS_SHOWN;
    const text = `GV ${names.slice(0, LECTURERS_SHOWN).join(", ")}${hidden > 0 ? ` +${hidden}` : ""}`;
    return h("span", { class: "option-lecturer", title: `Giảng viên: ${names.join(", ")}` }, text);
  }

  function detailBox(entry) {
    return h(
      "div",
      { class: "option-more" },
      h(
        "ul",
        {},
        entry.sessions.map((s) =>
          h(
            "li",
            {},
            [
              `${s.day} slot ${s.slot}`,
              Core.formatTime(s.time),
              Core.sessionSpan(s) && `từ ${Core.formatDateSpan(Core.sessionSpan(s)).replace(" – ", " đến ")}`,
              s.room && `phòng ${s.room}`,
              s.lecturer && `GV ${s.lecturer}`
            ]
              .filter(Boolean)
              .join(", ")
          )
        )
      ),
      entry.isFull &&
        entry.sessions.length > 0 &&
        h(
          "button",
          {
            type: "button",
            class: "link",
            onclick: () => {
              saveMyClass(entry.subjectId, {
                code: entry.subjectCode,
                label: entry.classShortName,
                courseId: entry.courseId,
                sessions: entry.sessions,
                source: "manual"
              });
              state.selectedKey = null;
              render();
            }
          },
          "Đây là lớp tôi đang học"
        ),
      entry.isFull && crossClassLink(),
      classPageLink(entry)
    );
  }

  /** FAP's own page for swapping classes with a student who is in the full class. */
  function crossClassLink() {
    return h(
      "a",
      { class: "link", href: CROSS_CLASS_CHANGE_PATH, target: "_blank", rel: "noopener" },
      "Lớp đầy? Đổi chéo với bạn đang học lớp này"
    );
  }

  function confirmBox(option) {
    const { entry, clashes } = option;
    const mine = myClasses()[entry.subjectId];
    const from = mine && mine.label && !isMyClass(entry) ? ` từ ${mine.label}` : "";
    return h(
      "div",
      { class: "option-more", tabindex: "-1", role: "group", "aria-label": "Xác nhận gửi đơn" },
      h("p", { class: "confirm-title" }, `Chuyển ${entry.subjectCode}${from} sang ${entry.classShortName}?`),
      clashes.length > 0 &&
        h(
          "p",
          { class: "option-note bad" },
          `Lớp này trùng với ${clashNames(clashes).join(", ")}.`
        ),
      entry.isFull && h("p", {}, "FAP không còn liệt kê lớp này (đã đầy hoặc bị đóng). Nếu vừa có chỗ trống, đơn sẽ được gửi ngay."),
      entry.isFull && crossClassLink(),
      h("p", { class: "hint" }, `Lý do trong đơn: ${(state.reasonText || "").trim() || DEFAULT_REASON}`),
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          {
            type: "button",
            class: "btn primary",
            "data-fk": `send-${entry.uniqueKey}`,
            onclick: () => submitTransfer(entry)
          },
          clashes.length > 0 ? "Vẫn gửi đơn" : "Gửi đơn"
        ),
        h(
          "button",
          {
            type: "button",
            class: "btn",
            onclick: () => {
              state.confirmKey = null;
              render();
            }
          },
          "Hủy"
        )
      )
    );
  }

  // ---- open / close ----

  function isModal() {
    return Boolean(ui && ui.panel.open && ui.panel.matches(":modal"));
  }

  function loadIfNeeded() {
    if (!state.lastScanTime && !state.isScanning) scanAllTransferableClasses();
  }

  /** Full screen, over the page. */
  function openPanel() {
    ensureUi();
    state.isOpen = true;
    if (!isModal()) {
      // Shown inline with the open attribute (see showInline): drop it before going modal.
      if (ui.panel.open) ui.panel.removeAttribute("open");
      ui.panel.classList.remove("inline");
      ui.panel.showModal();
    }
    render();
    loadIfNeeded();
  }

  /** Leaves full screen: back into FAP's page when the panel lives there, else hidden. */
  function closePanel() {
    if (!ui || !ui.panel.open) return;
    if (isModal()) {
      ui.panel.close(); // the "close" listener decides what comes next
    } else if (!inlineHome) {
      ui.panel.removeAttribute("open");
      state.isOpen = false;
    }
  }

  function togglePanel() {
    if (isModal()) closePanel();
    else openPanel();
  }

  /**
   * Shows the panel in place inside the page. Set through the open attribute, not show():
   * show() would move focus into the panel, and with it scroll the page, on every load.
   */
  function showInline() {
    ui.panel.classList.add("inline");
    if (!ui.panel.open) ui.panel.setAttribute("open", "");
    state.isOpen = true;
  }

  /** Puts the panel into FAP's page, right before anchor, open. Calling it again moves it. */
  function embedIn(anchor) {
    ensureUi();
    if (!anchor || !anchor.parentElement) return;
    if (host.nextElementSibling !== anchor) anchor.before(host);
    host.classList.add("inline-home");
    inlineHome = true;
    ui.launcher.hidden = true;
    if (!isModal()) showInline();
    render();
    loadIfNeeded();
  }

  /** Takes the panel out of FAP's page; it is then opened from the launcher again. */
  function unembed() {
    if (!ui || !inlineHome) return;
    inlineHome = false;
    host.classList.remove("inline-home");
    document.body.appendChild(host);
    ui.launcher.hidden = false;
    if (!isModal()) {
      ui.panel.removeAttribute("open");
      ui.panel.classList.remove("inline");
      state.isOpen = false;
    }
    render();
  }

  /** Brings the panel into view: scrolls to it in FAP's page, or opens it full screen. */
  function reveal() {
    ensureUi();
    if (inlineHome && !isModal()) {
      showInline();
      render();
      loadIfNeeded();
      ui.panel.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    openPanel();
  }

  /** Opens the panel at a subject, and at one of its classes when uniqueKey is given. */
  function showSubject(subjectId, uniqueKey) {
    reveal();
    if (!state.subjects.some((s) => s.subjectId === subjectId)) return;
    selectSubject(subjectId);
    if (uniqueKey) selectOption(uniqueKey);
  }

  /** Opens the panel at a subject by its code, once the subject list has loaded. */
  function openPanelForSubjectCode(code) {
    state.focusSubjectCode = String(code || "").toUpperCase();
    reveal();
    applyFocus();
  }

  let focusNotice = null;

  function applyFocus() {
    const code = state.focusSubjectCode;
    if (!code || state.isScanning || !state.lastScanTime) return;
    state.focusSubjectCode = "";
    const subj = state.subjects.find((s) => s.subjectCode.toUpperCase() === code);
    if (subj) {
      // The warning about a subject asked for earlier no longer applies.
      if (focusNotice && state.notice === focusNotice) state.notice = null;
      selectSubject(subj.subjectId);
      return;
    }
    setNotice(
      "warning",
      `FAP hiện không cho xin chuyển lớp môn ${code}.`,
      "Môn này không có trong danh sách môn được chuyển lớp của học kỳ đang chọn."
    );
    focusNotice = state.notice;
    render();
  }

  App.panel = Object.freeze({
    embedIn,
    ensureUi,
    h,
    openPanel,
    openPanelForSubjectCode,
    render,
    reveal,
    showSubject,
    togglePanel,
    unembed
  });
})((globalThis.FapSwitcher = globalThis.FapSwitcher || {}));
