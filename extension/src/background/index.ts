import extractorScript from "../content/index.ts?script";

// Runs only when the user clicks the toolbar icon, so no broad host permissions.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: [extractorScript],
  });
});
