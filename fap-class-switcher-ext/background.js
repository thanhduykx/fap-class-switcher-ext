// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
const FAP_TRANSFER_URL =
  "https://fap.fpt.edu.vn/Application/Create?applicationTypeId=896f9f01-814a-8d72-b71b-d709297ddbdd#fap-switcher";

// Desktop notifications asked for by a FAP tab. A click brings that tab back and opens
// the panel at the class. The tab for each notification is kept in session storage,
// since the service worker may be stopped between showing and clicking.
const NOTIFY_PREFIX = "fap-switcher:";

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "FAP_SWITCHER_NOTIFY" || !sender.tab || !sender.tab.id) return false;
  const title = String(msg.title || "").slice(0, 120);
  const message = String(msg.message || "").slice(0, 300);
  if (!title) return false;
  const id = `${NOTIFY_PREFIX}${Date.now()}`;
  chrome.notifications.create(
    id,
    { type: "basic", iconUrl: "icons/icon128.png", title, message, priority: 2 },
    async () => {
      await chrome.storage.session.set({
        [id]: { tabId: sender.tab.id, windowId: sender.tab.windowId, target: msg.target || null }
      });
      sendResponse({ ok: !chrome.runtime.lastError });
    }
  );
  return true; // answers after the notification is created
});

chrome.notifications.onClicked.addListener(async (id) => {
  if (!id.startsWith(NOTIFY_PREFIX)) return;
  chrome.notifications.clear(id);
  const saved = (await chrome.storage.session.get(id))[id];
  await chrome.storage.session.remove(id);
  if (!saved) return;
  try {
    await chrome.windows.update(saved.windowId, { focused: true });
    await chrome.tabs.update(saved.tabId, { active: true });
    await chrome.tabs.sendMessage(saved.tabId, { type: "FAP_SWITCHER_SHOW", target: saved.target });
  } catch (_err) {
    // The tab was closed: open the transfer page instead.
    await chrome.tabs.create({ url: FAP_TRANSFER_URL });
  }
});

chrome.notifications.onClosed.addListener((id) => {
  if (id.startsWith(NOTIFY_PREFIX)) chrome.storage.session.remove(id);
});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab && tab.id && tab.url && tab.url.startsWith("https://fap.fpt.edu.vn/")) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "FAP_SWITCHER_TOGGLE" });
      return;
    } catch (_err) {
      // Content script not ready yet; reload or navigate to transfer page.
    }
  }

  const existingTabs = await chrome.tabs.query({ url: "https://fap.fpt.edu.vn/*" });
  if (existingTabs.length > 0 && existingTabs[0].id) {
    const targetTab = existingTabs[0];
    await chrome.tabs.update(targetTab.id, { active: true });
    try {
      await chrome.tabs.sendMessage(targetTab.id, { type: "FAP_SWITCHER_OPEN" });
      return;
    } catch (_err) {
      // Fall through and open transfer URL.
    }
  }

  await chrome.tabs.create({ url: FAP_TRANSFER_URL });
});
