import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { StudyNotes, TranscriptEntry } from "../shared/types";
import { availability, deriveCaptureState, hostnameOf, readError, sourceKindFromUrl } from "./capture";
import { CapturePanel } from "./CapturePanel";
import { FactChecks } from "./FactChecks";
import { Notes } from "./Notes";
import { Tabs } from "./Tabs";
import { TopBar } from "./TopBar";
import { Transcript } from "./Transcript";
import type {
  BackendState, CaptionStatus, Capabilities, ExportFormat, FactCheck, SessionOption, SourceKind, WorkspaceTab
} from "./types";

const DEFAULT_API = "https://notetaker-extension.onrender.com";
const CAPABILITIES_TIMEOUT_MS = 30_000; // The free hosting tier can take ~30 s to wake from sleep.

type CaptionMessage = TranscriptEntry & { sourceUrl?: string; title?: string };
type GenerationEvent =
  | { type: "status"; phase: string; message: string }
  | { type: "delta"; text: string }
  | { type: "complete"; notes: StudyNotes; metrics: { generation_seconds: number } }
  | { type: "error"; message: string };
type StatusLine = { text: string; tone: "info" | "error" };

const EMPTY_CAPABILITIES: Capabilities = { deepgram_enabled: false, tavily_enabled: false, deepseek_enabled: false };

export default function App() {
  const [sessionId, setSessionId] = useState("");
  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [notes, setNotes] = useState<StudyNotes | null>(null);
  const [statusLine, setStatusLine] = useState<StatusLine>({ text: "Ready", tone: "info" });
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generationText, setGenerationText] = useState("");
  const [generationPhase, setGenerationPhase] = useState("");
  const [recording, setRecording] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("transcript");
  const [sourceTitle, setSourceTitle] = useState("Waiting for a source");
  const [sourceKind, setSourceKind] = useState<SourceKind>("unknown");
  const [sourceUrl, setSourceUrl] = useState("");
  const [audioStatus, setAudioStatus] = useState("");
  const [caption, setCaption] = useState<CaptionStatus | null>(null);
  const [interimText, setInterimText] = useState("");
  const [packetCount, setPacketCount] = useState(0);
  const [factChecks, setFactChecks] = useState<FactCheck[]>([]);
  const [checkingFacts, setCheckingFacts] = useState(false);
  const [capabilities, setCapabilities] = useState<Capabilities>(EMPTY_CAPABILITIES);
  const [backend, setBackend] = useState<BackendState>("checking");
  const [apiHost, setApiHost] = useState(hostnameOf(DEFAULT_API));
  const apiRef = useRef(DEFAULT_API);
  const backendRef = useRef<BackendState>("checking");
  const sessionRef = useRef<{ sourceUrl: string; id: string } | null>(null);
  const sessionPromiseRef = useRef<{ sourceUrl: string; promise: Promise<string> } | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const seenRef = useRef(new Set<string>());

  const say = useCallback((text: string, tone: StatusLine["tone"] = "info") => setStatusLine({ text, tone }), []);
  const setBackendState = useCallback((next: BackendState) => { backendRef.current = next; setBackend(next); }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const response = await fetch(apiRef.current + "/api/sessions?limit=50");
      if (!response.ok) return;
      const data = await response.json() as { sessions?: SessionOption[] };
      setSessions(data.sessions || []);
    } catch { /* Keep the workspace usable when history is unavailable. */ }
  }, []);

  const refreshCapabilities = useCallback(async () => {
    setBackendState("checking");
    try {
      const response = await fetch(apiRef.current + "/api/capabilities", { signal: AbortSignal.timeout(CAPABILITIES_TIMEOUT_MS) });
      if (!response.ok) throw new Error("Capabilities request failed: " + response.status);
      const data = await response.json() as Record<string, unknown>;
      setCapabilities({
        deepgram_enabled: Boolean(data.deepgram_enabled ?? data.deepgram),
        tavily_enabled: Boolean(data.tavily_enabled ?? data.tavily),
        deepseek_enabled: Boolean(data.deepseek_enabled)
      });
      setBackendState("online");
    } catch {
      setBackendState("offline");
    }
  }, [setBackendState]);

  /** The offscreen document is the source of truth for whether capture is really running. */
  const syncCaptureState = useCallback(async () => {
    const state = await chrome.runtime.sendMessage({ type: "GET_AUDIO_CAPTURE_STATE" }).catch(() => null) as { active?: boolean } | null;
    setRecording(Boolean(state?.active));
  }, []);

  const loadSession = useCallback(async (id: string) => {
    if (!id) return;
    setBusy(true);
    try {
      const [transcriptResponse, checksResponse, notesResponse] = await Promise.all([
        fetch(apiRef.current + "/api/sessions/" + encodeURIComponent(id) + "/transcript?limit=5000"),
        fetch(apiRef.current + "/api/sessions/" + encodeURIComponent(id) + "/fact-checks").catch(() => null),
        fetch(apiRef.current + "/api/sessions/" + encodeURIComponent(id) + "/notes").catch(() => null)
      ]);
      if (!transcriptResponse.ok) throw new Error("Could not load this session's transcript.");
      const data = await transcriptResponse.json() as { entries?: TranscriptEntry[] };
      const entries = data.entries || [];
      setTranscript(entries);
      seenRef.current = new Set(entries.map((entry) => entry.id));
      const selected = sessions.find((item) => item.id === id);
      if (selected) {
        setSourceUrl(selected.sourceUrl || "");
        setSourceTitle(selected.title);
        setSourceKind(sourceKindFromUrl(selected.sourceUrl));
        sessionRef.current = { id, sourceUrl: selected.sourceUrl };
      }
      if (checksResponse?.ok) {
        const checks = await checksResponse.json() as { factChecks?: FactCheck[] };
        setFactChecks(checks.factChecks || []);
      } else setFactChecks([]);
      if (notesResponse?.ok) {
        const notesData = await notesResponse.json() as { notes?: StudyNotes | null };
        setNotes(notesData.notes || null);
      } else setNotes(null);
      setInterimText("");
      setSessionId(id);
      setActiveTab("transcript");
      say("Session loaded · " + entries.length.toLocaleString() + " transcript segments");
    } catch (error) {
      say(error instanceof Error ? error.message : "Session could not be loaded.", "error");
    } finally { setBusy(false); }
  }, [sessions, say]);

  useEffect(() => {
    let disposed = false;
    chrome.storage.local.get(["apiBaseUrl"]).then((data) => {
      if (disposed) return;
      if (typeof data.apiBaseUrl === "string") apiRef.current = data.apiBaseUrl;
      setApiHost(hostnameOf(apiRef.current));
      void Promise.all([refreshSessions(), refreshCapabilities()]);
    });
    const listener = (message: { type?: string; payload?: any; message?: string; packetCount?: number }) => {
      if (message.type === "AUDIO_CAPTURE_STATUS") {
        const next = message.message || "";
        setAudioStatus(next);
        if (/stopped/i.test(next)) setRecording(false);
        else if (/not configured|session not found|unauthorized|failed|closed|error/i.test(next)) void syncCaptureState();
        else if (/connected|connecting|captured|active/i.test(next)) setRecording(true);
        return;
      }
      if (message.type === "YOUTUBE_CAPTION_STATUS" && message.payload) {
        setCaption({ enabled: Boolean(message.payload.enabled), message: message.payload.message || "" });
        say(message.payload.message || "YouTube captions status changed.");
        return;
      }
      if (message.type === "AUDIO_PACKET_STATUS") {
        setPacketCount(Number(message.packetCount) || 0);
        return;
      }
      if (message.type === "AUDIO_TRANSCRIPT" && message.payload) {
        const audio = message.payload as { text: string; is_final: boolean; timestamp: number; id?: string };
        setSourceKind("tab-audio");
        if (audio.is_final && audio.id && !seenRef.current.has(audio.id)) {
          seenRef.current.add(audio.id);
          setTranscript((current) => [...current, { id: audio.id as string, text: audio.text, timestamp: audio.timestamp }]);
          setInterimText("");
          say("Audio transcript updated");
        } else if (!audio.is_final) setInterimText(audio.text);
        return;
      }
      if (message.type !== "YOUTUBE_TRANSCRIPT_DELTA" || !message.payload) return;
      const entry = message.payload as CaptionMessage;
      if (entry.title) setSourceTitle(entry.title);
      setSourceKind("youtube");
      if (seenRef.current.has(entry.id)) return;
      seenRef.current.add(entry.id);
      setTranscript((current) => [...current, entry]);
      say("Caption received · saving");
      if (entry.sourceUrl) {
        void ensureSession(entry.sourceUrl, entry.title || "YouTube study session")
          .then((id) => enqueueSave(id, entry))
          .then(() => { say("Caption saved"); void refreshSessions(); })
          .catch((error: unknown) => say(error instanceof Error ? error.message : "Automatic transcript saving failed.", "error"));
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    const onFocus = () => { if (backendRef.current === "offline") void refreshCapabilities(); };
    window.addEventListener("focus", onFocus);
    return () => {
      disposed = true;
      chrome.runtime.onMessage.removeListener(listener);
      window.removeEventListener("focus", onFocus);
    };
    // ensureSession/enqueueSave only touch refs and stable setters, so they are intentionally not dependencies.
  }, [refreshSessions, refreshCapabilities, syncCaptureState, say]);

  useEffect(() => {
    let disposed = false;
    chrome.storage.local.get(["activeWorkspaceCache", "audioCaptureState", "apiBaseUrl"]).then(async (stored) => {
      if (typeof stored.apiBaseUrl === "string") apiRef.current = stored.apiBaseUrl;
      const cached = stored.activeWorkspaceCache as {
        sessionId?: string; sourceTitle?: string; sourceKind?: SourceKind; sourceUrl?: string;
        transcript?: TranscriptEntry[]; notes?: StudyNotes | null; factChecks?: FactCheck[]; activeTab?: WorkspaceTab;
      } | undefined;
      if (cached) {
        setSessionId(cached.sessionId || "");
        setSourceTitle(cached.sourceTitle || "Waiting for a source");
        setSourceKind(cached.sourceKind || "unknown");
        setSourceUrl(cached.sourceUrl || "");
        setTranscript(cached.transcript || []);
        setNotes(cached.notes || null);
        setFactChecks(cached.factChecks || []);
        setActiveTab(cached.activeTab || "transcript");
        if (cached.sessionId) {
          sessionRef.current = { id: cached.sessionId, sourceUrl: cached.sourceUrl || "" };
          seenRef.current = new Set((cached.transcript || []).map((entry) => entry.id));
        }
      }
      const persisted = stored.audioCaptureState as { active?: boolean; sessionId?: string } | undefined;
      if (persisted?.active) setRecording(true);
      const state = await chrome.runtime.sendMessage({ type: "GET_AUDIO_CAPTURE_STATE" }).catch(() => null) as { active?: boolean; sessionId?: string; packetCount?: number; status?: string } | null;
      if (!disposed && state?.active) {
        setRecording(true);
        setPacketCount(state.packetCount || 0);
        setAudioStatus(state.status || "Restored active tab-audio capture");
        if (state.sessionId) setSessionId(state.sessionId);
      } else if (!disposed) {
        setRecording(false);
        void chrome.storage.local.set({ audioCaptureState: { active: false } });
      }
      if (cached?.sessionId) {
        void fetch(apiRef.current + "/api/sessions/" + encodeURIComponent(cached.sessionId) + "/transcript?limit=5000")
          .then((response) => response.ok ? response.json() : null)
          .then((remote) => {
            if (!disposed && remote?.entries) {
              setTranscript(remote.entries);
              seenRef.current = new Set(remote.entries.map((entry: TranscriptEntry) => entry.id));
            }
          }).catch(() => undefined);
        void fetch(apiRef.current + "/api/sessions/" + encodeURIComponent(cached.sessionId) + "/notes")
          .then((response) => response.ok ? response.json() : null)
          .then((remote) => { if (!disposed && remote?.notes) setNotes(remote.notes); })
          .catch(() => undefined);
      }
    });
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    const timer = window.setTimeout(() => {
      void chrome.storage.local.set({
        activeWorkspaceCache: {
          sessionId, sourceTitle, sourceKind, sourceUrl,
          transcript: transcript.slice(-300), notes, factChecks, activeTab,
          cachedAt: Date.now()
        }
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [sessionId, sourceTitle, sourceKind, sourceUrl, transcript, notes, factChecks, activeTab]);

  async function ensureSession(url: string, title: string): Promise<string> {
    if (sessionRef.current?.sourceUrl === url) return sessionRef.current.id;
    if (sessionPromiseRef.current?.sourceUrl === url) return sessionPromiseRef.current.promise;
    const promise = (async () => {
      const response = await fetch(apiRef.current + "/api/sessions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, source_url: url })
      });
      if (!response.ok) throw new Error("Session creation failed: " + response.status);
      const data = await response.json() as { id: string };
      sessionRef.current = { sourceUrl: url, id: data.id };
      setSessionId(data.id);
      setSourceTitle(title);
      setSourceUrl(url);
      setSourceKind(url.includes("youtube.com") || url.includes("youtu.be") ? "youtube" : "unknown");
      return data.id;
    })();
    sessionPromiseRef.current = { sourceUrl: url, promise };
    try { return await promise; }
    finally { if (sessionPromiseRef.current?.promise === promise) sessionPromiseRef.current = null; }
  }

  function enqueueSave(id: string, entry: TranscriptEntry): Promise<void> {
    const task = saveQueueRef.current.then(async () => {
      let lastError: Error | null = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const response = await fetch(apiRef.current + "/api/sessions/" + id + "/transcript", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ entries: [entry] })
          });
          if (!response.ok) throw new Error("Transcript save failed: " + response.status);
          lastError = null; break;
        } catch (error) {
          lastError = error instanceof Error ? error : new Error("Transcript save failed.");
          if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 700));
        }
      }
      if (lastError) throw lastError;
    });
    saveQueueRef.current = task.catch(() => undefined);
    return task;
  }

  function newSession() {
    if (recording) return;
    sessionRef.current = null;
    sessionPromiseRef.current = null;
    seenRef.current = new Set();
    setSessionId(""); setTranscript([]); setNotes(null); setFactChecks([]);
    setInterimText(""); setPacketCount(0); setAudioStatus(""); setGenerationText(""); setGenerationPhase("");
    setSourceTitle("Waiting for a source"); setSourceKind("unknown"); setSourceUrl("");
    setActiveTab("transcript");
    void chrome.storage.local.remove("activeWorkspaceCache");
    say("New session. Start capture or turn on YouTube captions.");
  }

  async function startAudioCapture() {
    try {
      setAudioStatus(""); setPacketCount(0);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined || !tab.url) throw new Error("Open the lecture tab before starting capture.");
      if (!tab.url.startsWith("https://") && !tab.url.startsWith("http://")) throw new Error("Chrome can capture audio only from a regular website tab.");
      const response = await fetch(apiRef.current + "/api/sessions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: tab.title || "Audio lecture", source_url: tab.url })
      });
      if (!response.ok) throw new Error("Could not create an audio session: " + await readError(response, String(response.status)));
      const session = await response.json() as { id: string };
      sessionRef.current = { sourceUrl: tab.url, id: session.id };
      setSessionId(session.id);
      setSourceTitle(tab.title || "Tab audio");
      setSourceUrl(tab.url);
      setSourceKind("tab-audio");
      setActiveTab("transcript");
      setTranscript([]); setNotes(null); setFactChecks([]); setInterimText(""); setPacketCount(0); seenRef.current.clear();
      const result = await chrome.runtime.sendMessage({
        type: "START_AUDIO_CAPTURE", tabId: tab.id, sessionId: session.id, apiBaseUrl: apiRef.current
      }) as { started: boolean; error?: string };
      if (!result?.started) throw new Error(result?.error || "Could not start tab audio capture.");
      setRecording(true);
      say("Capturing tab audio · connecting to transcription");
      void refreshSessions();
    } catch (error) {
      setAudioStatus(error instanceof Error ? error.message : "Audio capture failed.");
      setRecording(false);
    }
  }

  async function stopAudioCapture() {
    try { await chrome.runtime.sendMessage({ type: "STOP_AUDIO_CAPTURE" }); }
    finally { setRecording(false); setInterimText(""); setAudioStatus("Audio capture stopped."); }
  }

  async function saveTranscript() {
    if (!sessionId) return;
    setBusy(true);
    try { await saveQueueRef.current; say("Queued captions saved"); }
    catch (error) { say(error instanceof Error ? error.message : "Transcript save failed.", "error"); }
    finally { setBusy(false); }
  }

  async function generateNotes() {
    if (!sessionId || transcript.length === 0) { say("Capture lecture content before generating notes.", "error"); return; }
    setGenerating(true); setGenerationText(""); setGenerationPhase("Preparing lecture transcript"); setActiveTab("notes");
    say("Generating notes");
    try {
      await saveQueueRef.current;
      const response = await fetch(apiRef.current + "/api/sessions/" + sessionId + "/generate-notes/stream", { method: "POST" });
      if (!response.ok || !response.body) throw new Error(await readError(response, "Could not start note generation."));
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let completed = false;
      while (true) {
        const result = await reader.read(); if (result.done) break;
        buffer += decoder.decode(result.value, { stream: true });
        const events = buffer.split("\n\n"); buffer = events.pop() || "";
        for (const rawEvent of events) {
          const line = rawEvent.split("\n").find((value) => value.startsWith("data:"));
          if (!line) continue;
          const event = JSON.parse(line.slice(5).trim()) as GenerationEvent;
          if (event.type === "status") setGenerationPhase(event.message);
          else if (event.type === "delta") setGenerationText((current) => current + event.text);
          else if (event.type === "complete") { completed = true; setNotes(event.notes); say("Notes saved · " + event.metrics.generation_seconds + "s"); }
          else if (event.type === "error") throw new Error(event.message);
        }
      }
      if (!completed) throw new Error("Generation stream ended before notes were completed. Retry.");
    } catch (error) { say(error instanceof Error ? error.message : "Note generation failed.", "error"); }
    finally { setGenerating(false); }
  }

  async function factCheckLecture() {
    if (!sessionId) return;
    setCheckingFacts(true);
    try {
      const response = await fetch(apiRef.current + "/api/sessions/" + sessionId + "/fact-check", { method: "POST" });
      const data = await response.json().catch(() => ({})) as { detail?: string; factChecks?: FactCheck[] };
      if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Fact-checking failed.");
      setFactChecks(data.factChecks || []);
      say("Fact-check complete · " + (data.factChecks || []).length + " claims");
    } catch (error) { say(error instanceof Error ? error.message : "Fact-checking failed.", "error"); }
    finally { setCheckingFacts(false); }
  }

  async function downloadExport(format: ExportFormat) {
    if (!sessionId) return;
    try {
      const response = await fetch(apiRef.current + "/api/sessions/" + encodeURIComponent(sessionId) + "/export?format=" + format);
      if (!response.ok) throw new Error("Export failed: " + response.status);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "notetaker-" + sessionId + (format === "markdown" ? ".md" : ".json");
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      say("Session export downloaded (" + (format === "markdown" ? "Markdown" : "JSON") + ")");
    } catch (error) {
      say(error instanceof Error ? error.message : "Export failed.", "error");
    }
  }

  const deepgramAvailability = availability(backend, capabilities.deepgram_enabled);
  const deepseekAvailability = availability(backend, capabilities.deepseek_enabled);
  const tavilyAvailability = availability(backend, capabilities.tavily_enabled);
  const captureState = deriveCaptureState(recording, audioStatus, packetCount);

  const sessionBlock = !sessionId ? "Start a session first."
    : transcript.length === 0 ? "Capture some transcript first."
    : recording ? "Stop capture to continue."
    : null;
  const notesReason = sessionBlock
    ?? (deepseekAvailability === "off" ? "DEEPSEEK_API_KEY is missing on the backend."
    : deepseekAvailability === "offline" ? "The backend is unreachable."
    : deepseekAvailability === "checking" ? "Checking the backend…"
    : generating ? "Notes are being generated." : null);
  const factReason = sessionBlock
    ?? (tavilyAvailability === "off" ? "TAVILY_API_KEY is missing on the backend."
    : deepseekAvailability === "off" ? "DEEPSEEK_API_KEY is missing on the backend."
    : tavilyAvailability === "offline" ? "The backend is unreachable."
    : tavilyAvailability === "checking" ? "Checking the backend…"
    : generating ? "Wait for notes to finish." : null);

  return <main className="flex h-full min-h-[420px] flex-col overflow-hidden bg-paper text-ink">
    <TopBar
      sessions={sessions} sessionId={sessionId} currentTitle={sourceTitle} recording={recording}
      backend={backend} capabilities={capabilities} apiHost={apiHost}
      onSessionChange={(id) => { void loadSession(id); }} onNewSession={newSession}
      onExport={(format) => { void downloadExport(format); }} onRecheck={() => { void refreshCapabilities(); }}/>
    <CapturePanel
      sourceTitle={sourceTitle} sourceKind={sourceKind} captureState={captureState} statusMessage={audioStatus}
      packetCount={packetCount} caption={caption} recording={recording} audioAvailability={deepgramAvailability}
      busy={busy} onToggle={() => { void (recording ? stopAudioCapture() : startAudioCapture()); }}/>
    <Tabs active={activeTab} onChange={setActiveTab} counts={{
      transcript: transcript.length > 0 ? transcript.length.toLocaleString() : undefined,
      notes: generating ? "…" : notes ? "✓" : undefined,
      "fact-checks": factChecks.length > 0 ? String(factChecks.length) : undefined
    }}/>
    <div role="tabpanel" id={"panel-" + activeTab} aria-labelledby={"tab-" + activeTab} className="min-h-0 flex-1">
      {activeTab === "transcript" && <Transcript
        entries={transcript} interimText={interimText} recording={recording} busy={busy}
        canGenerate={notesReason === null} generateReason={notesReason}
        onSave={() => { void saveTranscript(); }} onGenerate={() => { void generateNotes(); }}/>}
      {activeTab === "notes" && <Notes
        notes={notes} generating={generating} generationText={generationText} phase={generationPhase}
        canGenerate={notesReason === null} generateReason={notesReason} availability={deepseekAvailability}
        onGenerate={() => { void generateNotes(); }}/>}
      {activeTab === "fact-checks" && <FactChecks
        checks={factChecks} busy={checkingFacts} canCheck={factReason === null && !busy} checkReason={factReason}
        sourcesAvailability={tavilyAvailability} analysisAvailability={deepseekAvailability}
        onCheck={() => { void factCheckLecture(); }}/>}
    </div>
    <div role={statusLine.tone === "error" ? "alert" : "status"} className="flex shrink-0 items-center gap-2 border-t border-rule bg-wash px-4 py-1.5 text-meta">
      {statusLine.tone === "error" && <AlertTriangle size={12} className="shrink-0 text-live" aria-hidden="true"/>}
      <span className={"min-w-0 truncate " + (statusLine.tone === "error" ? "font-semibold text-live" : "text-ink-3")} title={statusLine.text}>{statusLine.text}</span>
    </div>
  </main>;
}
