import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Download, Plus, RefreshCw } from "lucide-react";
import { useDismiss } from "./hooks";
import type { Availability, BackendState, Capabilities, ExportFormat, SessionOption } from "./types";

type TopBarProps = {
  sessions: SessionOption[];
  sessionId: string;
  currentTitle: string;
  recording: boolean;
  backend: BackendState;
  capabilities: Capabilities;
  apiHost: string;
  onSessionChange: (id: string) => void;
  onNewSession: () => void;
  onExport: (format: ExportFormat) => void;
  onRecheck: () => void;
};

function shortDate(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function TopBar(props: TopBarProps) {
  const { sessions, sessionId, currentTitle, recording, backend, capabilities } = props;
  const known = sessions.some((session) => session.id === sessionId);
  const enabledCount = [capabilities.deepgram_enabled, capabilities.tavily_enabled, capabilities.deepseek_enabled].filter(Boolean).length;
  const healthLabel = backend === "checking" ? "Checking" : backend === "offline" ? "Offline" : enabledCount === 3 ? "Online" : "Partial";

  return <div className="flex items-center gap-1.5 border-b border-rule px-3 py-2">
    <label className="min-w-0 flex-1">
      <span className="sr-only">Session</span>
      <select className="field" value={sessionId} disabled={recording}
        title={recording ? "Stop capture to switch sessions" : "Switch session"}
        onChange={(event) => props.onSessionChange(event.target.value)}>
        {!sessionId && <option value="">No session selected</option>}
        {sessionId && !known && <option value={sessionId}>{currentTitle || "Current session"}</option>}
        {sessions.map((session) => <option key={session.id} value={session.id}>
          {session.title}{shortDate(session.createdAt) ? " · " + shortDate(session.createdAt) : ""}
        </option>)}
      </select>
    </label>
    <button type="button" className="icon-btn" onClick={props.onNewSession} disabled={recording}
      aria-label="Start a new session" title={recording ? "Stop capture first" : "New session"}><Plus size={16} aria-hidden="true"/></button>
    <ExportMenu disabled={!sessionId} onExport={props.onExport}/>
    <HealthMenu label={healthLabel} backend={backend} capabilities={capabilities} apiHost={props.apiHost} onRecheck={props.onRecheck}/>
  </div>;
}

function ExportMenu({ disabled, onExport }: { disabled: boolean; onExport: (format: ExportFormat) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { close(); buttonRef.current?.focus(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  return <div ref={rootRef} className="relative" onKeyDown={move}>
    <button ref={buttonRef} type="button" className="btn btn-quiet px-2" disabled={disabled}
      aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}
      title={disabled ? "Select a session to export" : "Export session"}>
      <Download size={15} aria-hidden="true"/><span>Export</span>
    </button>
    {open && <div role="menu" aria-label="Export format" className="absolute right-0 top-9 z-40 w-44 border border-rule-strong bg-paper py-1 shadow-[0_6px_0_rgb(var(--rule))]">
      {([["markdown", "Markdown (.md)"], ["json", "JSON (.json)"]] as const).map(([format, label]) =>
        <button key={format} type="button" role="menuitem" className="block w-full px-3 py-2 text-left text-ui hover:bg-wash"
          onClick={() => { close(); onExport(format); }}>{label}</button>)}
    </div>}
  </div>;
}

function HealthMenu({ label, backend, capabilities, apiHost, onRecheck }: { label: string; backend: BackendState; capabilities: Capabilities; apiHost: string; onRecheck: () => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  const rows: Array<{ name: string; detail: string; state: Availability }> = [
    { name: "Live tab audio", detail: "Deepgram", state: stateOf(backend, capabilities.deepgram_enabled) },
    { name: "Study notes", detail: "DeepSeek", state: stateOf(backend, capabilities.deepseek_enabled) },
    { name: "Fact-check sources", detail: "Tavily", state: stateOf(backend, capabilities.tavily_enabled) }
  ];

  return <div ref={rootRef} className="relative">
    <button type="button" className="btn btn-quiet gap-1.5 px-2" aria-haspopup="dialog" aria-expanded={open}
      aria-label={"Service status: " + label} onClick={() => setOpen((value) => !value)}>
      <span aria-hidden="true" className={"inline-block h-2 w-2 rounded-full border border-ink " + (backend === "online" ? "bg-ink" : backend === "offline" ? "bg-transparent" : "bg-ink-3 opacity-60")}/>
      <span className="text-meta">{label}</span>
    </button>
    {open && <div role="dialog" aria-label="Service status" className="absolute right-0 top-9 z-40 w-64 border border-rule-strong bg-paper p-3 shadow-[0_6px_0_rgb(var(--rule))]">
      <p className="kicker">Backend</p>
      <p className="mt-1 text-ui text-ink">
        {backend === "online" ? "Reachable" : backend === "offline" ? "Unreachable" : "Checking…"}
        <span className="block break-all font-mono text-meta text-ink-3">{apiHost}</span>
      </p>
      {backend === "checking" && <p className="mt-1 text-meta text-ink-3">Free hosting can take around 30 seconds to wake up.</p>}
      {backend === "offline" && <p className="mt-1 text-meta text-ink-2">Check your connection or the API URL, then re-check. Saved notes stay available once it is back.</p>}
      <ul className="mt-3 divide-y divide-rule border-y border-rule">
        {rows.map((row) => <li key={row.name} className="flex items-baseline justify-between gap-3 py-1.5">
          <span className="text-ui text-ink">{row.name}<span className="ml-1.5 text-meta text-ink-3">{row.detail}</span></span>
          <span className="text-meta font-semibold text-ink-2">{row.state === "on" ? "Available" : row.state === "off" ? "Not configured" : row.state === "offline" ? "Unknown" : "…"}</span>
        </li>)}
      </ul>
      <button type="button" className="btn btn-secondary mt-3 w-full" onClick={onRecheck}><RefreshCw size={13} aria-hidden="true"/>Re-check</button>
    </div>}
  </div>;
}

function stateOf(backend: BackendState, enabled: boolean): Availability {
  if (backend === "checking") return "checking";
  if (backend === "offline") return "offline";
  return enabled ? "on" : "off";
}
