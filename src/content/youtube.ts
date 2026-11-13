(() => {
  const SELECTORS = [
    ".ytp-caption-segment",
    ".captions-text .caption-visual-line",
    ".caption-window .captions-text"
  ];

  let lastText = "";
  let lastVideoTime = -1;
  let observer: MutationObserver | undefined;

  function getCaptionText(): string {
    for (const selector of SELECTORS) {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
      const text = nodes.map((node) => node.innerText.trim()).filter(Boolean).join(" ");
      if (text) return text.replace(/\\s+/g, " ").trim();
    }
    return "";
  }

  function readVideoTime(): number | undefined {
    const video = document.querySelector<HTMLVideoElement>("video");
    return video && Number.isFinite(video.currentTime) ? video.currentTime : undefined;
  }

  function emitCaption(): void {
    const text = getCaptionText();
    if (!text || text === lastText) return;

    const videoTime = readVideoTime();
    // Caption DOM nodes often contain the complete current line. Ignore repeats
    // and only emit a changed caption snapshot.
    lastText = text;
    if (videoTime !== undefined && videoTime === lastVideoTime && text.length < 3) return;
    lastVideoTime = videoTime ?? lastVideoTime;

    chrome.runtime.sendMessage({
      type: "YOUTUBE_TRANSCRIPT_DELTA",
      payload: {
        id: crypto.randomUUID(),
        text,
        timestamp: Date.now(),
        videoTime,
        sourceUrl: location.href,
        title: document.title.replace(/ - YouTube$/, "")
      }
    }).catch(() => undefined);
  }

  function attachObserver(): void {
    observer?.disconnect();
    const root = document.querySelector("#movie_player") || document.body;
    observer = new MutationObserver(() => emitCaption());
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    emitCaption();
  }

  const start = () => {
    attachObserver();
    const captionsButton = document.querySelector<HTMLElement>(".ytp-subtitles-button");
    if (captionsButton?.getAttribute("aria-pressed") !== "true") {
      // Do not toggle captions without an explicit user action.
      console.info("[Study Notes AI] Turn on YouTube captions to capture the transcript.");
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  // YouTube can replace the player during navigation.
  document.addEventListener("yt-navigate-finish", attachObserver);
})();