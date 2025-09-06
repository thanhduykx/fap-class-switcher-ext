// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Entry point, loaded last (see manifest.json). The modules before it only define
// functions; everything that has an effect on the page starts here, once.
(function (App) {
  "use strict";

  if (window.__FAP_QUICK_SWITCHER_LOADED__) return;
  window.__FAP_QUICK_SWITCHER_LOADED__ = true;

  const REQUIRED = ["api", "store", "rules", "scanner", "panel", "addons"];
  const missing = REQUIRED.filter((name) => !App[name]);
  if (!globalThis.FapSwitcherCore || !globalThis.FapSwitcherPlanner || !globalThis.FapSwitcherStyles || missing.length > 0) {
    console.error("[FAP Switcher] Thiếu module:", missing.join(", ") || "schedule_parser.js / combo_planner.js / panel_styles.js");
    return;
  }

  const { currentPage } = App.api;
  const { loadSaved, state, subscribe } = App.store;
  const { setAutoRefresh, watchVisibility } = App.scanner;
  const { ensureUi, openPanel, render, reveal, showSubject, togglePanel } = App.panel;
  const { start: startAddons } = App.addons;

  // The toolbar button opens FAP's transfer page with this hash to ask for the panel.
  // Without it the page shows the panel embedded above FAP's own form (unless turned
  // off in the options), and the extension's info box under the form.
  const OPEN_PANEL_HASH = "#fap-switcher";

  subscribe(render);
  watchVisibility();

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.type === "FAP_SWITCHER_TOGGLE") {
        togglePanel();
        sendResponse({ ok: true });
      } else if (msg && msg.type === "FAP_SWITCHER_OPEN") {
        openPanel();
        sendResponse({ ok: true });
      } else if (msg && msg.type === "FAP_SWITCHER_SHOW") {
        const target = msg.target || {};
        if (typeof target.subjectId === "string" && target.subjectId) {
          showSubject(target.subjectId, typeof target.uniqueKey === "string" ? target.uniqueKey : undefined);
        } else {
          openPanel();
        }
        sendResponse({ ok: true });
      }
    });
  }

  async function init() {
    await loadSaved();
    // Resume the saved auto refresh. It only scans once a first load has happened
    // (panel opened, or FAP's transfer form shown).
    setAutoRefresh(state.autoRefreshSec, { remember: false });
    ensureUi();
    startAddons();
    if (currentPage() === "transferForm" && window.location.hash === OPEN_PANEL_HASH) reveal();
  }

  init();
})((globalThis.FapSwitcher = globalThis.FapSwitcher || {}));
