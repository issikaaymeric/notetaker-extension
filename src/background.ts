chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const stored = await chrome.storage.local.get(["apiBaseUrl"]);
  if (!stored.apiBaseUrl) {
    await chrome.storage.local.set({ apiBaseUrl: "http://localhost:8000" });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "YOUTUBE_TRANSCRIPT_DELTA") {
    chrome.runtime.sendMessage(message).catch(() => undefined);
    sendResponse({ received: true, tabId: sender.tab?.id });
    return false;
  }

  if (message?.type === "OPEN_SIDE_PANEL" && sender.tab?.id !== undefined) {
    chrome.sidePanel.open({ tabId: sender.tab.id })
      .then(() => sendResponse({ opened: true }))
      .catch((error) => sendResponse({ opened: false, error: String(error) }));
    return true;
  }

  return false;
});