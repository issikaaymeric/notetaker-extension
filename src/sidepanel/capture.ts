import type { Availability, BackendState, CaptureState } from "./types";

/**
 * The offscreen document reports free-text status strings. This maps them (plus
 * the authoritative `recording` flag and packet counter) onto a small state
 * machine so the UI never has to pattern-match text itself.
 */
export function deriveCaptureState(recording: boolean, message: string, packetCount: number): CaptureState {
  const text = message.toLowerCase();
  if (!recording) {
    if (!text) return "idle";
    if (/stopped|closed/.test(text)) return "stopped";
    return "error";
  }
  if (/reconnect|disconnected|interrupted/.test(text)) return "reconnecting";
  if (/connecting/.test(text) && packetCount === 0) return "connecting";
  if (packetCount > 0 || /connected|active/.test(text)) return "streaming";
  return "connecting";
}

export const CAPTURE_LABEL: Record<CaptureState, string> = {
  idle: "Ready",
  connecting: "Connecting",
  streaming: "Recording",
  reconnecting: "Reconnecting",
  stopped: "Stopped",
  error: "Error"
};

export function availability(backend: BackendState, enabled: boolean): Availability {
  if (backend === "checking") return "checking";
  if (backend === "offline") return "offline";
  return enabled ? "on" : "off";
}

export function sourceKindFromUrl(url: string | undefined | null): "youtube" | "tab-audio" {
  return url && (url.includes("youtube.com") || url.includes("youtu.be")) ? "youtube" : "tab-audio";
}

/** Extracts FastAPI's `{"detail": "..."}` message from a failed response, falling back gracefully. */
export async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const raw = await response.text();
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as { detail?: unknown };
      if (typeof parsed.detail === "string") return parsed.detail;
    } catch { /* Not JSON; use the raw text below. */ }
    return raw.length > 240 ? fallback : raw;
  } catch {
    return fallback;
  }
}

/** Only http(s) links are rendered as anchors; anything else (javascript:, data:) is dropped. */
export function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function hostnameOf(value: string): string {
  try { return new URL(value).hostname.replace(/^www\./, ""); } catch { return value; }
}

export function formatEntryTime(entry: { timestamp: number; videoTime?: number }): { label: string; iso?: string } {
  if (typeof entry.videoTime === "number" && Number.isFinite(entry.videoTime)) {
    const total = Math.max(0, Math.floor(entry.videoTime));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
    return { label: (h > 0 ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0") };
  }
  const date = new Date(entry.timestamp);
  if (Number.isNaN(date.getTime())) return { label: "—" };
  return {
    label: date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    iso: date.toISOString()
  };
}
