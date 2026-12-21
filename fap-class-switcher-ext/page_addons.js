// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function (App) {
  "use strict";

  // Additions to FAP's own pages. They use FAP's Bootstrap classes so they look like part
  // of the site, and only add elements: if FAP changes its markup they just stop showing.
  // - seat alerts: tab title flash, a short beep and a notice when a class gets a free seat;
  // - the panel itself, embedded above FAP's own transfer form (can be turned off);
  // - an info box under the class picker of FAP's own transfer form;
  // - "Đổi lớp" buttons in the weekly timetable.

  const Core = globalThis.FapSwitcherCore;
  const { CROSS_CLASS_CHANGE_PATH, currentPage } = App.api;
  const { BUSY_CODE, changed, myClasses, on, setNotice, state } = App.store;
  const { isEnrolledIn, isPending, weekSessions, withListDates } = App.rules;
  const { requestSummary, scanAllTransferableClasses } = App.scanner;
  const { embedIn, h, openPanelForSubjectCode, showSubject, unembed } = App.panel;

  // Sent by fap_page_bridge.js (page world) when FAP's jQuery/select2 pickers change.
  const BRIDGE_EVENT = "fap-switcher:field-change";
  const FORM_BOX_ID = "fap-switcher-form-info";
  const CELL_BUTTON_CLASS = "fap-switcher-cell-btn";
  const SUBJECT_CODE_RE = /^[A-Za-z]{2,6}\d{2,4}[A-Za-z]?$/;
  // Narrower than this, the three areas of the panel no longer fit side by side.
  const EMBED_MIN_WIDTH = 960;

  function debounce(fn, ms) {
    let timer = null;
    return () => {
      clearTimeout(timer);
      timer = setTimeout(fn, ms);
    };
  }

  // ---- seat alerts ----

  let flashTimer = null;
  let titleBeforeFlash = "";

  function alertOpenings(openings) {
    const names = openings.map((e) => `${e.subjectCode} ${e.classShortName}`).join(", ");
    setNotice("success", `Vừa có chỗ: ${names}.`, "Mở bảng đổi lớp và bấm Chuyển nếu muốn giành chỗ.");
    changed();
    if (!state.alertOpenings) return;
    flashTitle(`(!) Có chỗ: ${names}`);
    beep();
    const first = openings[0];
    notifyDesktop(`Lớp vừa có chỗ: ${names}`, "Bấm để mở lớp trong bảng đổi lớp.", {
      subjectId: first.subjectId,
      uniqueKey: first.uniqueKey
    });
  }

  /** FAP answered requests sent from here. */
  function alertAnswers(answered) {
    const lines = answered.map(requestSummary);
    const anyNo = answered.some((s) => s.verdict === "rejected");
    setNotice(anyNo ? "warning" : "success", lines[0], lines.slice(1).join(" "));
    changed();
    flashTitle(anyNo ? "(!) Đơn bị từ chối" : "(!) Đơn đã được duyệt");
    notifyDesktop(anyNo ? "Đơn chuyển lớp bị từ chối" : "Đơn chuyển lớp đã được duyệt", lines.join("\n"), {
      subjectId: answered[0].subjectId
    });
  }

  /**
   * Asks the extension for a desktop notification, only when the FAP tab is not in view
   * (the notice in the page is enough otherwise). target: where a click should lead.
   */
  function notifyDesktop(title, message, target) {
    if (!state.desktopNotify || (!document.hidden && document.hasFocus())) return;
    try {
      chrome.runtime.sendMessage({ type: "FAP_SWITCHER_NOTIFY", title, message, target }, () => {
        // Read lastError so Chrome does not log it (e.g. the extension was just reloaded).
        void chrome.runtime.lastError;
      });
    } catch (_err) {
      // Extension reloaded: this page has to be reloaded to talk to it again.
    }
  }

  /** Alternates the tab title until the student looks at the tab. */
  function flashTitle(message) {
    if (flashTimer) return;
    titleBeforeFlash = document.title;
    let showMessage = false;
    flashTimer = setInterval(() => {
      showMessage = !showMessage;
      document.title = showMessage ? message : titleBeforeFlash;
    }, 1000);

    const stop = () => {
      if (document.hidden || !flashTimer) return;
      clearInterval(flashTimer);
      flashTimer = null;
      document.title = titleBeforeFlash;
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("focus", stop);
    };
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("focus", stop);
    // Already looking at the tab: a few flashes are enough.
    if (!document.hidden && document.hasFocus()) setTimeout(stop, 6000);
  }

  function beep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.08;
      osc.connect(gain).connect(ctx.destination);
      osc.onended = () => ctx.close();
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch (_err) {
      // No sound allowed yet (no click on the page): the title flash still shows.
    }
  }

  // ---- FAP's own transfer form ----

  function fieldSelect(name) {
    return (
      document.querySelector(`select[data-field-name="${name}"]`) ||
      document.querySelector(`#test-create-app-form select[name="${name}"]`)
    );
  }

  function sessionLine(s) {
    return [`${s.day} slot ${s.slot}`, Core.formatTime(s.time), s.room && `phòng ${s.room}`, s.lecturer && `GV ${s.lecturer}`]
      .filter(Boolean)
      .join(", ");
  }

  function badge(kind, text) {
    return h("span", { class: `badge bg-${kind} ms-2` }, text);
  }

  /** What the info box says about the class picked in FAP's form. */
  function formInfoContent(subjectId, courseId) {
    const entry =
      state.courseEntries.find((e) => e.subjectId === subjectId && e.courseId === courseId) ||
      state.courseEntries.find((e) => e.courseId === courseId);
    if (!entry) {
      const text =
        state.isScanning || !state.lastScanTime
          ? "Đang tải lịch các lớp…"
          : "Extension chưa có lịch của lớp này. Bấm Tải lại trong bảng đổi lớp.";
      return [h("span", { class: "text-muted" }, text)];
    }

    const option = Core.rankOptions([withListDates(entry)], weekSessions(entry.subjectId))[0];
    const sure = option.clashes.filter((c) => c.certain);
    const clashNames = Array.from(
      new Set((sure.length > 0 ? sure : option.clashes).map((c) => (c.code === BUSY_CODE ? "giờ bận" : c.code)))
    );
    let status = badge("success", "Không trùng lịch");
    if (isEnrolledIn(entry)) status = badge("secondary", "Lớp bạn đang học");
    else if (isPending(entry)) status = badge("info", "Đã gửi đơn, chờ FAP");
    else if (sure.length > 0) status = badge("danger", `Trùng ${clashNames.join(", ")}`);
    else if (option.clashes.length > 0) status = badge("warning", `Có thể trùng ${clashNames.join(", ")} (chưa rõ ngày học)`);
    else if (entry.isFull) status = badge("warning", "Không còn mở");
    else if (entry.sessions.length === 0) status = badge("secondary", "Chưa có lịch");

    const mine = myClasses()[entry.subjectId];
    const parts = [
      h("div", { class: "fw-semibold" }, `${entry.subjectCode} lớp ${entry.classShortName}`, status),
      entry.sessions.length > 0
        ? h("ul", { class: "mb-1 ps-3" }, entry.sessions.map((s) => h("li", {}, sessionLine(s))))
        : h("div", { class: "text-muted" }, "FAP chưa ghi thứ và slot của lớp này."),
      mine &&
        mine.label &&
        !isEnrolledIn(entry) &&
        h("div", { class: "text-muted" }, `Lớp hiện tại: ${mine.label} (${Core.formatSessionsSummary(mine.sessions)})`),
      entry.sessions.length > 0 &&
        h("div", { class: "text-muted" }, `Nếu chuyển: đến trường ${option.studyDays} ngày/tuần (tính các môn đã có lịch).`),
      h(
        "div",
        { class: "mt-1 d-flex flex-wrap gap-2" },
        // type="button": this box sits inside FAP's form and must never submit it.
        h(
          "button",
          { type: "button", class: "btn btn-sm btn-outline-primary", onclick: () => showSubject(entry.subjectId, entry.uniqueKey) },
          "So sánh trong bảng đổi lớp"
        ),
        entry.isFull &&
          h("a", { class: "btn btn-sm btn-link", href: CROSS_CLASS_CHANGE_PATH, target: "_blank", rel: "noopener" }, "Lớp đầy? Đổi chéo")
      )
    ];
    return parts;
  }

  function renderFormInfo() {
    const courseSelect = fieldSelect("courseId");
    const subjectSelect = fieldSelect("subjectId");
    let box = document.getElementById(FORM_BOX_ID);
    if (!courseSelect || !courseSelect.value) {
      if (box) box.remove();
      return;
    }
    const subjectId = subjectSelect ? subjectSelect.value : "";
    const courseId = courseSelect.value;
    // Redraw only when something it shows changed (its own insertion also wakes the observer).
    const signature = JSON.stringify([
      subjectId,
      courseId,
      state.isScanning,
      state.lastScanTime && state.lastScanTime.getTime(),
      myClasses(),
      state.enrollmentByTerm[state.selectedTermId] || null
    ]);
    const anchor = courseSelect.closest(".mb-3, .form-group") || courseSelect.parentElement;
    if (box && box.dataset.signature === signature && box.parentElement === anchor) return;

    if (!box) {
      box = document.createElement("div");
      box.id = FORM_BOX_ID;
      box.className = "alert alert-light border small mt-2 mb-0";
      box.setAttribute("role", "status");
    }
    box.dataset.signature = signature;
    box.replaceChildren(...formInfoContent(subjectId, courseId).filter(Boolean));
    if (box.parentElement !== anchor) anchor.appendChild(box);
  }

  // ---- the panel inside FAP's transfer page ----

  /**
   * Where the panel goes: right before the branch of the page that holds FAP's form, at
   * the first level wide enough for the panel. FAP's markup is not known in detail, so
   * this goes by width: a form in a narrow centred column does not squeeze the panel.
   */
  function embedAnchor(form) {
    const card = form.closest(".card") || form;
    // The panel goes in as a sibling of the returned element. Its parent must not be a
    // flex or grid box (Bootstrap's .row is one): the panel would become a column next
    // to the form instead of a block above it.
    const laysOutChildren = (el) => /flex|grid/.test(getComputedStyle(el).display);
    let branch = card;
    let fallback = null;
    while (branch.parentElement && branch.parentElement !== document.body) {
      const parent = branch.parentElement;
      if (!laysOutChildren(parent)) {
        if (parent.clientWidth >= EMBED_MIN_WIDTH) return branch;
        fallback = branch; // widths only grow going up: keep the widest so far
      }
      if (parent.tagName === "MAIN") break;
      branch = parent;
    }
    // Nothing is wide enough (small window): the widest place a block can go.
    return fallback || card;
  }

  function syncEmbed() {
    const form = document.getElementById("test-create-app-form");
    if (state.embedOnForm && form) embedIn(embedAnchor(form));
    else unembed();
  }

  function watchTransferForm() {
    const form = document.getElementById("test-create-app-form");
    if (!form) return;
    syncEmbed();
    on("embedChanged", syncEmbed);
    const update = debounce(renderFormInfo, 120);
    form.addEventListener("change", update); // plain selects
    document.addEventListener(BRIDGE_EVENT, update); // jQuery / select2, relayed from the page
    new MutationObserver(update).observe(form, { childList: true, subtree: true });
    on("change", update); // the extension's data arrived or changed
    if (!state.lastScanTime && !state.isScanning) scanAllTransferableClasses();
    update();
  }

  // ---- weekly timetable ----

  function decorateTimetable(root) {
    for (const title of root.querySelectorAll(".weekly-timetable-cell-title")) {
      // Placed next to the title, not inside it, so FAP's text stays as it was.
      if (title.dataset.fapSwitcher) continue;
      const code = (title.textContent || "").trim().split(" - ")[0].trim();
      if (!SUBJECT_CODE_RE.test(code)) continue;
      title.dataset.fapSwitcher = "1";
      title.after(
        h(
          "button",
          {
            type: "button",
            class: `btn btn-link btn-sm p-0 ms-1 align-baseline ${CELL_BUTTON_CLASS}`,
            title: `Xem các lớp ${code} có thể chuyển sang`,
            onclick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              openPanelForSubjectCode(code);
            }
          },
          "Đổi lớp"
        )
      );
    }
  }

  function watchTimetable() {
    // FAP loads each week into this container with its own script.
    const root = document.getElementById("weekly-timetable-container") || document.body;
    const update = debounce(() => decorateTimetable(root), 100);
    new MutationObserver(update).observe(root, { childList: true, subtree: true });
    decorateTimetable(root);
  }

  function start() {
    on("openings", alertOpenings);
    on("requestsAnswered", alertAnswers);
    const page = currentPage();
    if (page === "transferForm") watchTransferForm();
    if (page === "timetable") watchTimetable();
  }

  App.addons = Object.freeze({
    start
  });
})((globalThis.FapSwitcher = globalThis.FapSwitcher || {}));
