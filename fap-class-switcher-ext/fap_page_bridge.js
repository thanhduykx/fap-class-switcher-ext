// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Runs in the page's own JavaScript world (manifest: "world": "MAIN"), unlike the other
// scripts. FAP builds its form pickers with jQuery/select2, which report a choice with
// jQuery's trigger("change"): only jQuery handlers see that, the extension does not.
// This script only listens and relays each change as a plain DOM event the extension
// can hear. It does not change FAP's code, data or form.
(function () {
  "use strict";

  if (window.__FAP_SWITCHER_BRIDGE__) return;
  window.__FAP_SWITCHER_BRIDGE__ = true;

  const EVENT = "fap-switcher:field-change";
  const SELECTOR = "#test-create-app-form select";
  const EVENTS = "change.fapSwitcher select2:select.fapSwitcher select2:clear.fapSwitcher";

  function relay(event) {
    try {
      (event && event.target ? event.target : document).dispatchEvent(new Event(EVENT, { bubbles: true }));
    } catch (_err) {
      // Never let the relay disturb FAP's own handlers.
    }
  }

  function attach() {
    const $ = window.jQuery;
    if (typeof $ !== "function" || !$.fn || typeof $.fn.on !== "function") return false;
    $(document).on(EVENTS, SELECTOR, relay);
    return true;
  }

  // jQuery may load after this script; give it ten seconds.
  if (!attach()) {
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (attach() || tries >= 20) clearInterval(timer);
    }, 500);
  }
})();
