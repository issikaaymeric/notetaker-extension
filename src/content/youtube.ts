(() => {
  const SELECTORS = [
    ".ytp-caption-segment",
    ".captions-text .caption-visual-line",
    ".caption-window .captions-text"
  ];

  const seen = new Set<string>();
  let observer: MutationObserver | undefined;

  function readVideoTime(): number | undefined {
    const video = document.querySelector<HTMLVideoElement>("video");
    return video && Number.isFinite(video.currentTime) ? video.currentTime : undefined;
  }

  function emitNewCaptionSegments(): void {
    let segments: string[] = [];
    for (const selector of SELECTORS) {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
      if (nodes.length) {
        segments = nodes.map((node) => node.innerText.trim()).filter(Boolean);
        break;
      }
    }

    const videoTime = readVideoTime();
    for (const rawText of segments) {
      const text = rawText.replace(/\s+/g, " ").trim();
      const dedupeKey = `${Math.floor(videoTime ?? Date.now() / 1000)}:${text}`;
      if (!text || seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      if (seen.size > 1000) {
        const oldest = seen.values().next().value;
        if (oldest) seen.delete(oldest);
      }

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
  }

  function attachObserver(): void {
    observer?.disconnect();
    const root = document.querySelector("#movie_player") || document.body;
    observer = new MutationObserver(emitNewCaptionSegments);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    emitNewCaptionSegments();
  }

  function start(): void {
    attachObserver();
    const captionsButton = document.querySelector<HTMLElement>(".ytp-subtitles-button");
    if (captionsButton?.getAttribute("aria-pressed") !== "true") {
      console.info("[Study Notes AI] Turn on YouTube captions to capture the transcript.");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  document.addEventListener("yt-navigate-finish", attachObserver);
})();