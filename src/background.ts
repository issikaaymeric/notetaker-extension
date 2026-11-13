chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const stored = await chrome.storage.local.get(["apiBaseUrl"]);
  if (!stored.apiBaseUrl) {
    await chrome.storage.local.set({ apiBaseUrl: "http://localhost:8000" });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Relay content-script events to extension pages such as the side panel.
  // The marker prevents the service worker from relaying its own message again.
  if (message?.type === "YOUTUBE_TRANSCRIPT_DELTA" && sender.tab && !message.__relayed) {
    chrome.runtime.sendMessage({ ...message, __relayed: true }).catch(() => undefined);
    sendResponse({ received: true });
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
