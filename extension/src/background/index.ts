import extractorScript from "../content/index.ts?script";

const LAYOUT_URL = "http://127.0.0.1:8001/layout";
const LAYOUT_TIMEOUT_MS = 10_000;

// Runs only when the user clicks the toolbar icon, so no broad host permissions.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: [extractorScript],
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
