const PRODUCTION_API = "https://notetaker-extension.onrender.com";
const LOCAL_API = "http://localhost:8000";

chrome.runtime.onStartup.addListener(() => {
  // The offscreen document can outlive this worker. Its in-memory capture state
  // is authoritative after a service-worker restart.
  void chrome.runtime.sendMessage({ type: "OFFSCREEN_GET_STATE" }).catch(() => undefined);
});

chrome.runtime.onInstalled.addListener(async (details) => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const stored = await chrome.storage.local.get(["apiBaseUrl"]);

  // New installs use production. Existing installs migrate from the old
  // localhost default when the extension is updated.
  if (
    !stored.apiBaseUrl ||
    (details.reason === "update" && stored.apiBaseUrl === LOCAL_API)
  ) {
    await chrome.storage.local.set({ apiBaseUrl: PRODUCTION_API });
  }
});

let offscreenCreation: Promise<void> | null = null;

async function ensureOffscreenDocument() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!offscreenCreation) {
    offscreenCreation = chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA" as unknown as chrome.offscreen.Reason],
      justification: "Capture audio from the active tab after the user explicitly starts recording, then stream it for transcription."
    }).finally(() => { offscreenCreation = null; });
  }
  await offscreenCreation;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if ((message?.type === "YOUTUBE_TRANSCRIPT_DELTA" || message?.type === "YOUTUBE_CAPTION_STATUS") && sender.tab && !message.__relayed) {
    chrome.runtime.sendMessage({ ...message, __relayed: true }).catch(() => undefined);
    sendResponse({ received: true });
    return false;
  }

  if (message?.type === "START_AUDIO_CAPTURE") {
    (async () => {
      const streamId = await new Promise<string>((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: message.tabId }, (id) => {
          const error = chrome.runtime.lastError;
          if (error || !id) reject(new Error(error?.message || "Chrome did not provide an audio stream ID."));
          else resolve(id);
        });
      });
      await ensureOffscreenDocument();
      await chrome.runtime.sendMessage({
        type: "OFFSCREEN_START_AUDIO",
        streamId,
        apiBaseUrl: message.apiBaseUrl,
        sessionId: message.sessionId
      });
    })().then(() => sendResponse({ started: true }))
      .catch((error) => sendResponse({ started: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message?.type === "GET_AUDIO_CAPTURE_STATE") {
    chrome.runtime.sendMessage({ type: "OFFSCREEN_GET_STATE" })
      .then((state) => sendResponse(state || { active: false }))
      .catch(() => sendResponse({ active: false }));
    return true;
  }

  if (message?.type === "STOP_AUDIO_CAPTURE") {
    chrome.runtime.sendMessage({ type: "OFFSCREEN_STOP_AUDIO" })
      .then(() => sendResponse({ stopped: true }))
      .catch((error) => sendResponse({ stopped: false, error: String(error) }));
    return true;
  }

  if (message?.type === "OPEN_SIDE_PANEL" && sender.tab?.id !== undefined) {
    chrome.sidePanel.open({ tabId: sender.tab.id })
      .then(() => sendResponse({ opened: true }))
      .catch((error) => sendResponse({ opened: false, error: String(error) }));
    return true;
  }
  return false;
});
