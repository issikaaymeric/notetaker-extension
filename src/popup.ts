import "./popup.css";

const FALLBACK_API = "https://notetaker-extension.onrender.com";
const HEALTH_TIMEOUT_MS = 10_000;

type Capabilities = { deepgram_enabled: boolean; tavily_enabled: boolean; deepseek_enabled: boolean };
type CaptureSnapshot = { active?: boolean; packetCount?: number };
type Backend = "checking" | "online" | "offline";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // textContent only: tab titles are untrusted.
  return node;
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return ""; }
}

function describeTab(tab: chrome.tabs.Tab | undefined): { capturable: boolean; youtube: boolean; note: string } {
  const url = tab?.url ?? "";
  if (!url) return { capturable: false, youtube: false, note: "No active tab found." };
  if (!/^https?:\/\//.test(url)) return { capturable: false, youtube: false, note: "Chrome can't capture audio from this kind of page." };
  const youtube = /(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(hostOf(url).split(":")[0]);
  return {
    capturable: true,
    youtube,
    note: youtube
      ? "Turn on captions (CC) to capture the transcript, or capture this tab's audio."
      : "Audio playing in this tab can be captured. Not your microphone."
  };
}

async function main() {
  const root = document.querySelector<HTMLDivElement>("#popup-root");
  if (!root) return;

  const stored = await chrome.storage.local.get(["apiBaseUrl"]).catch(() => ({} as Record<string, unknown>));
  const apiBase = typeof stored.apiBaseUrl === "string" ? stored.apiBaseUrl : FALLBACK_API;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => [] as chrome.tabs.Tab[]);
  const info = describeTab(tab);

  const shell = el("main", "pop");
  const head = el("header", "pop-head");
  head.append(el("h1", "pop-title", "Notetaker"));
  const health = el("span", "pop-health");
  health.setAttribute("role", "status");
  const healthDot = el("span", "dot dot-wait");
  healthDot.setAttribute("aria-hidden", "true");
  const healthText = el("span", undefined, "Checking…");
  health.append(healthDot, healthText);
  head.append(health);

  const tabKicker = el("p", "kicker", "This tab");
  const tabTitle = el("p", "tab-title", tab?.title || "Untitled tab");
  const host = el("p", "host", tab?.url ? hostOf(tab.url) : "");
  const tabNote = el("p", "note", info.note);

  const captureKicker = el("p", "kicker", "Capture");
  const captureLine = el("p", "capture-line");
  captureLine.setAttribute("role", "status");
  const captureDot = el("span", "dot");
  captureDot.setAttribute("aria-hidden", "true");
  const captureText = el("span", undefined, "Ready");
  captureLine.append(captureDot, captureText);

  const servicesKicker = el("p", "kicker", "Services");
  const rows = el("ul", "rows");
  const serviceStates = new Map<string, HTMLSpanElement>();
  for (const [key, label] of [["deepgram", "Live tab audio"], ["deepseek", "Study notes"], ["tavily", "Fact-check sources"]] as const) {
    const item = el("li");
    const state = el("span", "state", "…");
    serviceStates.set(key, state);
    item.append(el("span", undefined, label), state);
    rows.append(item);
  }

  const openButton = el("button", "btn", "Open side panel");
  openButton.type = "button";
  const hint = el("p", "hint", "Start and stop capture from the side panel.");
  const error = el("p", "error");
  error.setAttribute("role", "alert");
  error.hidden = true;

  shell.append(head, tabKicker, tabTitle, host, tabNote, captureKicker, captureLine, servicesKicker, rows, openButton, hint, error);
  root.replaceChildren(shell);

  // Open synchronously from the click so Chrome still sees the user gesture.
  openButton.addEventListener("click", () => {
    if (tab?.id === undefined) { error.textContent = "No active tab to attach the side panel to."; error.hidden = false; return; }
    chrome.sidePanel.open({ tabId: tab.id })
      .then(() => window.close())
      .catch((reason: unknown) => {
        error.textContent = reason instanceof Error ? reason.message : "Could not open the side panel.";
        error.hidden = false;
      });
  });

  const setBackend = (state: Backend) => {
    healthDot.className = "dot " + (state === "online" ? "dot-on" : state === "checking" ? "dot-wait" : "");
    healthText.textContent = state === "online" ? "Online" : state === "offline" ? "Offline" : "Checking…";
  };
  const setServices = (capabilities: Capabilities | null) => {
    const label = (enabled: boolean | undefined) => capabilities === null ? "Unknown" : enabled ? "Available" : "Not configured";
    serviceStates.get("deepgram")!.textContent = label(capabilities?.deepgram_enabled);
    serviceStates.get("deepseek")!.textContent = label(capabilities?.deepseek_enabled);
    serviceStates.get("tavily")!.textContent = label(capabilities?.tavily_enabled);
  };

  const snapshot = await (chrome.runtime.sendMessage({ type: "GET_AUDIO_CAPTURE_STATE" }) as Promise<CaptureSnapshot | undefined>).catch(() => undefined);
  if (snapshot?.active) {
    captureDot.className = "dot dot-live";
    captureLine.classList.add("capture-live");
    captureText.textContent = "Recording" + (snapshot.packetCount ? " · " + snapshot.packetCount.toLocaleString() + " chunks" : "");
    openButton.textContent = "Open side panel (recording)";
  } else {
    captureText.textContent = info.capturable ? "Ready to capture" : "Can't capture this page";
  }

  try {
    const response = await fetch(apiBase.replace(/\/$/, "") + "/api/capabilities", { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json() as Record<string, unknown>;
    setServices({
      deepgram_enabled: Boolean(data.deepgram_enabled ?? data.deepgram),
      tavily_enabled: Boolean(data.tavily_enabled ?? data.tavily),
      deepseek_enabled: Boolean(data.deepseek_enabled)
    });
    setBackend("online");
  } catch {
    setServices(null);
    setBackend("offline");
    hint.textContent = "Backend not responding. Free hosting can take about 30 seconds to wake up; open the side panel to re-check.";
  }
}

void main();
