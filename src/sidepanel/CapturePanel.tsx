import { AlertTriangle, AudioLines, Circle, Info, LoaderCircle, Square } from "lucide-react";
import { CAPTURE_LABEL } from "./capture";
import type { Availability, CaptionStatus, CaptureState, SourceKind } from "./types";

type CapturePanelProps = {
  sourceTitle: string;
  sourceKind: SourceKind;
  captureState: CaptureState;
  statusMessage: string;
  packetCount: number;
  caption: CaptionStatus | null;
  recording: boolean;
  audioAvailability: Availability;
  busy: boolean;
  onToggle: () => void;
};

const SOURCE_LABEL: Record<SourceKind, string> = { youtube: "YouTube captions", "tab-audio": "Tab audio", unknown: "No source yet" };

function StateIcon({ state }: { state: CaptureState }) {
  switch (state) {
    case "streaming": return <span className="live-dot inline-block h-2.5 w-2.5 rounded-full bg-live" aria-hidden="true"/>;
    case "connecting":
    case "reconnecting": return <LoaderCircle size={13} className="animate-spin text-live" aria-hidden="true"/>;
    case "error": return <AlertTriangle size={13} className="text-live" aria-hidden="true"/>;
    case "stopped": return <Square size={10} className="text-ink-3" aria-hidden="true"/>;
    default: return <Circle size={11} className="text-ink-3" aria-hidden="true"/>;
  }
}

function blockedReason(availability: Availability): string | null {
  if (availability === "off") return "Live audio needs DEEPGRAM_API_KEY on the backend. YouTube captions still work without it.";
  if (availability === "offline") return "The backend is unreachable, so live audio can't start.";
  return null;
}

export function CapturePanel(props: CapturePanelProps) {
  const { captureState, recording, statusMessage, packetCount, caption } = props;
  const live = captureState === "streaming" || captureState === "connecting" || captureState === "reconnecting";
  const blocked = !recording ? blockedReason(props.audioAvailability) : null;
  const disabled = props.busy || Boolean(blocked) || (!recording && props.audioAvailability === "checking");
  const label = CAPTURE_LABEL[captureState];

  return <section aria-label="Capture" className="border-b border-rule bg-wash px-4 py-3">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="kicker">{SOURCE_LABEL[props.sourceKind]}</p>
        <h1 className="mt-0.5 truncate font-serif text-[17px] font-semibold leading-snug text-ink" title={props.sourceTitle}>{props.sourceTitle}</h1>
      </div>
      <button type="button" onClick={props.onToggle} disabled={disabled}
        className={"btn shrink-0 " + (recording ? "btn-live" : "btn-primary")}
        aria-label={recording ? "Stop tab audio capture" : "Start tab audio capture"}>
        {recording ? <Square size={12} fill="currentColor" aria-hidden="true"/> : <AudioLines size={14} aria-hidden="true"/>}
        {recording ? "Stop" : "Start capture"}
      </button>
    </div>

    <div className="mt-2.5 flex min-w-0 items-center gap-2 text-ui">
      <span className={"inline-flex shrink-0 items-center gap-1.5 font-semibold " + (live || captureState === "error" ? "text-live" : "text-ink-2")}>
        <StateIcon state={captureState}/>{label}
      </span>
      <span className="min-w-0 truncate text-meta text-ink-3" title={statusMessage}>
        {captureState === "streaming" && packetCount > 0 ? packetCount.toLocaleString() + " audio chunks sent" : statusMessage}
      </span>
    </div>
    {/* Announces state changes only. Packet counters are deliberately excluded so screen readers aren't flooded. */}
    <div className="sr-only" role="status" aria-live="polite">{label}{statusMessage ? ". " + statusMessage : ""}</div>
    {captureState === "error" && statusMessage && <p role="alert" className="mt-1 text-meta font-semibold text-live">{statusMessage}</p>}

    <p className="mt-2 flex items-start gap-1.5 text-meta text-ink-3">
      <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true"/>
      <span>{recording
        ? "Recording audio playing in this Chrome tab only. Not your microphone."
        : "Records audio playing in the active Chrome tab only. Not your microphone, desktop apps like Zoom, or chrome:// pages."}</span>
    </p>
    {caption && <p className="mt-1 text-meta text-ink-2">
      <span className="font-semibold">YouTube captions:</span> {caption.enabled ? "detected" : "off"}. {caption.enabled ? "Segments save automatically." : "Turn on CC in the player to capture a transcript."}
    </p>}
    {blocked && <p className="mt-2 border-l-2 border-verdict-mixed pl-2.5 text-meta text-ink-2">{blocked}</p>}
  </section>;
}
