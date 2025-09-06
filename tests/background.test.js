// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run from the repository root: node --test tests/*.test.js
// Runs background.js against a fake chrome API to check the notification flow.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "fap-class-switcher-ext", "background.js"), "utf8");

function fakeChrome() {
  const listeners = {};
  const on = (name) => ({ addListener: (fn) => (listeners[name] = fn) });
  const session = {};
  const calls = { created: [], cleared: [], focused: [], activated: [], sent: [], opened: [] };
  const chrome = {
    runtime: { onMessage: on("message"), lastError: undefined },
    action: { onClicked: on("action") },
    notifications: {
      create: (id, options, cb) => {
        calls.created.push({ id, options });
        cb();
      },
      clear: (id) => calls.cleared.push(id),
      onClicked: on("notificationClick"),
      onClosed: on("notificationClosed")
    },
    storage: {
      session: {
        set: async (obj) => Object.assign(session, obj),
        get: async (key) => (key in session ? { [key]: session[key] } : {}),
        remove: async (key) => delete session[key]
      }
    },
    windows: { update: async (id) => calls.focused.push(id) },
    tabs: {
      update: async (id) => calls.activated.push(id),
      sendMessage: async (id, msg) => {
        if (chrome.tabGone) throw new Error("No tab");
        calls.sent.push({ id, msg });
      },
      create: async (opts) => calls.opened.push(opts.url),
      query: async () => []
    }
  };
  vm.runInNewContext(source, { chrome, console });
  return { chrome, listeners, session, calls };
}

/** Objects made inside the vm come from another realm: compare them as plain data. */
const plain = (v) => JSON.parse(JSON.stringify(v));

function notify(env, msg, tab = { id: 7, windowId: 3 }) {
  return new Promise((resolve) => {
    const async = env.listeners.message(msg, { tab }, resolve);
    if (!async) resolve(undefined);
  });
}

test("a FAP tab's request shows a notification and remembers the tab", async () => {
  const env = fakeChrome();
  const reply = await notify(env, {
    type: "FAP_SWITCHER_NOTIFY",
    title: "Lớp vừa có chỗ: SWP391 SE1803",
    message: "Bấm để mở lớp",
    target: { subjectId: "s2", uniqueKey: "s2::c3" }
  });
  assert.deepEqual(plain(reply), { ok: true });
  const [{ id, options }] = env.calls.created;
  assert.equal(options.iconUrl, "icons/icon128.png");
  assert.equal(options.title, "Lớp vừa có chỗ: SWP391 SE1803");
  assert.deepEqual(plain(env.session[id]), { tabId: 7, windowId: 3, target: { subjectId: "s2", uniqueKey: "s2::c3" } });
});

test("clicking it brings the tab back and opens the class", async () => {
  const env = fakeChrome();
  await notify(env, { type: "FAP_SWITCHER_NOTIFY", title: "T", message: "M", target: { subjectId: "s1" } });
  const { id } = env.calls.created[0];
  await env.listeners.notificationClick(id);
  assert.deepEqual(env.calls.cleared, [id]);
  assert.deepEqual(env.calls.focused, [3]);
  assert.deepEqual(env.calls.activated, [7]);
  assert.deepEqual(plain(env.calls.sent), [{ id: 7, msg: { type: "FAP_SWITCHER_SHOW", target: { subjectId: "s1" } } }]);
  assert.equal(id in env.session, false);
});

test("a closed tab opens the transfer page instead", async () => {
  const env = fakeChrome();
  await notify(env, { type: "FAP_SWITCHER_NOTIFY", title: "T", message: "M" });
  env.chrome.tabGone = true;
  await env.listeners.notificationClick(env.calls.created[0].id);
  assert.equal(env.calls.opened.length, 1);
  assert.match(env.calls.opened[0], /\/Application\/Create\?applicationTypeId=.*#fap-switcher$/);
});

test("other messages, messages without a tab or a title, and foreign notifications are ignored", async () => {
  const env = fakeChrome();
  assert.equal(env.listeners.message({ type: "OTHER" }, { tab: { id: 1 } }, () => {}), false);
  assert.equal(env.listeners.message({ type: "FAP_SWITCHER_NOTIFY", title: "T" }, {}, () => {}), false);
  assert.equal(env.listeners.message({ type: "FAP_SWITCHER_NOTIFY", title: "" }, { tab: { id: 1 } }, () => {}), false);
  await env.listeners.notificationClick("someone-else:1");
  assert.equal(env.calls.created.length + env.calls.cleared.length, 0);
});
