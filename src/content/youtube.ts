(() => {
  const CAPTION_SELECTORS = [
    ".ytp-caption-segment",
    ".captions-text .caption-visual-line",
    ".caption-window .captions-text"
  ];
  const seen = new Map<string, number>();
  let captionObserver: MutationObserver | undefined;
  let observedRoot: Element | null = null;
  let playerObserver: MutationObserver | undefined;
  let lastCaption = "";
  let lastCaptionTime = 0;
  let lastEnabled: boolean | null = null;
  let attachQueued = false;

  const normalize = (value: string) =>
    value.toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();

  function reportCaptionState(enabled: boolean, reason?: string) {
    if (lastEnabled === enabled) return;
    lastEnabled = enabled;
    void chrome.runtime.sendMessage({
      type: "YOUTUBE_CAPTION_STATUS",
      payload: {
        enabled,
        message: enabled ? "YouTube captions detected" : (reason || "YouTube captions are off. Turn on CC to capture the transcript.")
      }
    }).catch(() => undefined);
  }

  function readVideoTime(): number | undefined {
    const video = document.querySelector<HTMLVideoElement>("video");
    return video && Number.isFinite(video.currentTime) ? video.currentTime : undefined;
  }

  function removeRollingOverlap(text: string): string {
    const previousTokens = normalize(lastCaption).split(" ").filter(Boolean);
    const nextTokens = text.split(/\s+/).filter(Boolean);
    const maxOverlap = Math.min(previousTokens.length, nextTokens.length, 12);
    let overlap = 0;
    for (let size = maxOverlap; size >= 2; size -= 1) {
      const a = previousTokens.slice(-size).join(" ");
      const b = nextTokens.slice(0, size).join(" ");
      if (a === b) { overlap = size; break; }
    }
    return nextTokens.slice(overlap).join(" ");
  }

  function emitNewCaptionSegments(): void {
    const captionsButton = document.querySelector<HTMLElement>(".ytp-subtitles-button");
    const enabled = captionsButton?.getAttribute("aria-pressed") === "true";
    if (enabled !== undefined) reportCaptionState(Boolean(enabled));
    if (!enabled) return;

    let nodes: HTMLElement[] = [];
    for (const selector of CAPTION_SELECTORS) {
      const found = Array.from(document.querySelectorAll<HTMLElement>(selector));
      if (found.length) { nodes = found; break; }
    }
    if (!nodes.length) return;

    const videoTime = readVideoTime();
    const now = Date.now();
    for (const node of nodes) {
      const raw = node.innerText.replace(/\s+/g, " ").trim();
      if (!raw) continue;
      const normalized = normalize(raw);
      const previousAt = seen.get(normalized);
      if (previousAt && now - previousAt < 7000) continue;

      let text = raw;
      if (normalize(lastCaption) && videoTime !== undefined && videoTime - lastCaptionTime < 4) {
        text = removeRollingOverlap(raw);
      }
      if (!text || normalize(text).length < 2) {
        lastCaption = raw;
        if (videoTime !== undefined) lastCaptionTime = videoTime;
        continue;
      }

      seen.set(normalized, now);
      if (seen.size > 500) {
        for (const [key, timestamp] of seen) {
          if (now - timestamp > 15_000) seen.delete(key);
        }
        while (seen.size > 500) seen.delete(seen.keys().next().value as string);
      }
      lastCaption = raw;
      if (videoTime !== undefined) lastCaptionTime = videoTime;

      void chrome.runtime.sendMessage({
        type: "YOUTUBE_TRANSCRIPT_DELTA",
        payload: {
          id: crypto.randomUUID(),
          text,
          timestamp: now,
          videoTime,
          sourceUrl: location.href,
          title: document.title.replace(/ - YouTube$/, "")
        }
      }).catch(() => undefined);
    }
  }

  function attachObserver(): void {
    const root = document.querySelector("#movie_player") || document.body;
    if (root === observedRoot && captionObserver) {
      emitNewCaptionSegments();
      return;
    }
    captionObserver?.disconnect();
    observedRoot = root;
    captionObserver = new MutationObserver(() => {
      if (attachQueued) return;
      attachQueued = true;
      queueMicrotask(() => {
        attachQueued = false;
        emitNewCaptionSegments();
      });
    });
    captionObserver.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-pressed"] });
    emitNewCaptionSegments();
  }

  function start(): void {
    attachObserver();
    playerObserver?.disconnect();
    playerObserver = new MutationObserver(() => {
      if (!document.querySelector("#movie_player")) return;
      playerObserver?.disconnect();
      playerObserver = undefined;
      attachObserver();
    });
    if (!document.querySelector("#movie_player")) {
      playerObserver.observe(document.body, { childList: true, subtree: true });
    }
    const button = document.querySelector<HTMLElement>(".ytp-subtitles-button");
    reportCaptionState(button?.getAttribute("aria-pressed") === "true",
      "YouTube captions are off. Turn on CC to capture the transcript.");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
  document.addEventListener("yt-navigate-finish", () => {
    lastCaption = "";
    lastCaptionTime = 0;
    seen.clear();
    attachObserver();
  });
})();
