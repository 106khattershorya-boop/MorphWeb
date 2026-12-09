import extractorScript from "../content/index.ts?script";

const LAYOUT_URL = "http://127.0.0.1:8001/layout";
const PLAN_URL = "http://127.0.0.1:8001/plan";
const LAYOUT_TIMEOUT_MS = 10_000;

const tabKey = (tabId: number) => `tab:${tabId}`;

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

// Runs only when the user clicks the toolbar icon, so no broad host permissions.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: [extractorScript],
  });

  const origin = originOf(tab.url);
  if (origin) {
    try {
      await chrome.permissions.request({ origins: [`${origin}/*`] });
    } catch {
      // Optional host permission is only needed for same-site auto-reapply on navigation.
    }
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") return;
  const key = tabKey(tabId);
  const stored = await chrome.storage.session.get(key);
  const savedOrigin = stored[key] as string | undefined;
  if (!savedOrigin) return;

  const currentOrigin = originOf(tab.url);
  if (currentOrigin === savedOrigin) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [extractorScript],
      });
    } catch {
      await chrome.storage.session.remove(key);
    }
  } else {
    await chrome.storage.session.remove(key);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await chrome.storage.session.remove(tabKey(tabId));
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "MORPHWEB_REDESIGN_STATE") {
    const tabId = sender.tab?.id;
    const origin = originOf(sender.tab?.url);
    if (tabId !== undefined) {
      const key = tabKey(tabId);
      if (message.enabled && origin) {
        void chrome.storage.session.set({ [key]: origin });
      } else {
        void chrome.storage.session.remove(key);
      }
    }
    return false;
  }

  if (message?.type === "MORPHWEB_PLAN") {
    (async () => {
      try {
        const res = await fetch(PLAN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(message.skeleton),
          signal: AbortSignal.timeout(LAYOUT_TIMEOUT_MS),
        });
        if (!res.ok) {
          sendResponse({ ok: false, error: `Plan service returned ${res.status}.` });
          return;
        }
        const plan = await res.json();
        sendResponse({ ok: true, plan });
      } catch (err) {
        const isTimeout = err instanceof DOMException && err.name === "TimeoutError";
        sendResponse({
          ok: false,
          error: isTimeout ? "AI plan request timed out." : "Could not reach AI plan service.",
        });
      }
    })();

    return true;
  }

  if (message?.type !== "MORPHWEB_LAYOUT") return false;

  (async () => {
    try {
      const res = await fetch(LAYOUT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: message.fields }),
        signal: AbortSignal.timeout(LAYOUT_TIMEOUT_MS),
      });
      if (!res.ok) {
        sendResponse({ ok: false, error: `Layout service returned ${res.status}.` });
        return;
      }
      const layout = await res.json();
      sendResponse({ ok: true, layout });
    } catch (err) {
      const isTimeout = err instanceof DOMException && err.name === "TimeoutError";
      sendResponse({
        ok: false,
        error: isTimeout ? "AI layout request timed out." : "Could not reach AI layout service.",
      });
    }
  })();

  return true;
});
