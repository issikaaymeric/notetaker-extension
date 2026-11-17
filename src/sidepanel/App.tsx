import { useCallback, useEffect, useRef, useState } from "react";
import type { StudyNotes, TranscriptEntry } from "../shared/types";
import { CaptureHeader, FactCheckList, NotesDocument, TranscriptFeed } from "./components";
import type { Capabilities, FactCheck, SessionOption, SourceKind, WorkspaceTab } from "./components";

const DEFAULT_API = "https://notetaker-extension.onrender.com";
type CaptionMessage = TranscriptEntry & { sourceUrl?: string; title?: string };
type GenerationEvent =
  | { type: "status"; phase: string; message: string }
  | { type: "delta"; text: string }
  | { type: "complete"; notes: StudyNotes; metrics: { generation_seconds: number } }
  | { type: "error"; message: string };

const EMPTY_CAPABILITIES: Capabilities = { deepgram_enabled: false, tavily_enabled: false, deepseek_enabled: false };

export default function App() {
  const [sessionId, setSessionId] = useState("");
  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [notes, setNotes] = useState<StudyNotes | null>(null);
  const [status, setStatus] = useState("Ready");
  const [busy, setBusy] = useState(false);
  const [generationText, setGenerationText] = useState("");
  const [recording, setRecording] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("transcript");
  const [sourceTitle, setSourceTitle] = useState("Waiting for a source");
  const [sourceKind, setSourceKind] = useState<SourceKind>("unknown");
  const [sourceUrl, setSourceUrl] = useState("");
  const [audioStatus, setAudioStatus] = useState("");
  const [interimText, setInterimText] = useState("");
  const [packetCount, setPacketCount] = useState(0);
  const [factChecks, setFactChecks] = useState<FactCheck[]>([]);
  const [checkingFacts, setCheckingFacts] = useState(false);
  const [capabilities, setCapabilities] = useState<Capabilities>(EMPTY_CAPABILITIES);
  const apiRef = useRef(DEFAULT_API);
  const sessionRef = useRef<{ sourceUrl: string; id: string } | null>(null);
  const sessionPromiseRef = useRef<{ sourceUrl: string; promise: Promise<string> } | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const seenRef = useRef(new Set<string>());

  const refreshSessions = useCallback(async () => {
    try {
      const response = await fetch(apiRef.current + "/api/sessions?limit=50");
      if (!response.ok) return;
      const data = await response.json() as { sessions?: SessionOption[] };
      setSessions(data.sessions || []);
    } catch { /* Keep the workspace usable when history is unavailable. */ }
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
        setSourceKind(selected.sourceUrl?.includes("youtube.com") || selected.sourceUrl?.includes("youtu.be") ? "youtube" : "tab-audio");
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
      setSessionId(id);
      setActiveTab("transcript");
      setStatus("Session loaded · " + entries.length.toLocaleString() + " transcript segments");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Session could not be loaded.");
    } finally { setBusy(false); }
  }, [sessions]);

  useEffect(() => {
    let disposed = false;
    chrome.storage.local.get(["apiBaseUrl"]).then((data) => {
      if (disposed) return;
      if (typeof data.apiBaseUrl === "string") apiRef.current = data.apiBaseUrl;
      void Promise.all([
        refreshSessions(),
        fetch(apiRef.current + "/api/capabilities")
          .then((response) => response.ok ? response.json() : null)
          .then((data) => { if (!disposed && data) setCapabilities({ deepgram_enabled: Boolean(data.deepgram_enabled ?? data.deepgram), tavily_enabled: Boolean(data.tavily_enabled ?? data.tavily), deepseek_enabled: Boolean(data.deepseek_enabled) }); })
          .catch(() => undefined)
      ]);
    });
    const listener = (message: { type?: string; payload?: any; message?: string; packetCount?: number }) => {
      if (message.type === "AUDIO_CAPTURE_STATUS") {
        const nextStatus = message.message || "";
        setAudioStatus(nextStatus);
        if (/stopped|failed|not configured|closed|error/i.test(nextStatus)) setRecording(false);
        if (/connected|active/i.test(nextStatus)) setRecording(true);
        return;
      }
      if (message.type === "YOUTUBE_CAPTION_STATUS" && message.payload) {
        setStatus(message.payload.message || "YouTube captions status changed.");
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
          setStatus("Audio transcript updated");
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
      setStatus("Caption received · saving");
      if (entry.sourceUrl) {
        void ensureSession(entry.sourceUrl, entry.title || "YouTube study session")
          .then((id) => enqueueSave(id, entry))
          .then(() => { setStatus("Caption saved"); void refreshSessions(); })
          .catch((error: unknown) => setStatus(error instanceof Error ? error.message : "Automatic transcript saving failed."));
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => { disposed = true; chrome.runtime.onMessage.removeListener(listener); };
  }, [refreshSessions]);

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

  async function startAudioCapture() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined || !tab.url) throw new Error("Open the lecture tab before starting capture.");
      if (!tab.url.startsWith("https://") && !tab.url.startsWith("http://")) throw new Error("Chrome can capture audio only from a regular website tab.");
      const response = await fetch(apiRef.current + "/api/sessions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: tab.title || "Audio lecture", source_url: tab.url })
      });
      if (!response.ok) throw new Error("Could not create an audio session: " + await response.text());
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
      setStatus("Capturing tab audio · connecting to transcription");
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
    try { await saveQueueRef.current; setStatus("Queued captions saved"); }
    catch (error) { setStatus(error instanceof Error ? error.message : "Transcript save failed."); }
    finally { setBusy(false); }
  }

  async function generateNotes() {
    if (!sessionId || transcript.length === 0) { setStatus("Capture lecture content before generating notes."); return; }
    setBusy(true); setNotes(null); setGenerationText(""); setStatus("Preparing lecture transcript");
    try {
      await saveQueueRef.current;
      const response = await fetch(apiRef.current + "/api/sessions/" + sessionId + "/generate-notes/stream", { method: "POST" });
      if (!response.ok || !response.body) throw new Error(await response.text() || "Could not start note generation.");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let completed = false;
      while (true) {
        const result = await reader.read(); if (result.done) break;
        buffer += decoder.decode(result.value, { stream: true });
        const events = buffer.split("\n\n"); buffer = events.pop() || "";
        for (const rawEvent of events) {
          const line = rawEvent.split("\n").find((value) => value.startsWith("data:"));
          if (!line) continue;
          const event = JSON.parse(line.slice(5).trim()) as GenerationEvent;
          if (event.type === "status") setStatus(event.message);
          else if (event.type === "delta") setGenerationText((current) => current + event.text);
          else if (event.type === "complete") { completed = true; setNotes(event.notes); setStatus("Notes saved · " + event.metrics.generation_seconds + "s"); }
          else if (event.type === "error") throw new Error(event.message);
        }
      }
      if (!completed) throw new Error("Generation stream ended before notes were completed. Retry.");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Note generation failed."); }
    finally { setBusy(false); }
  }

  async function factCheckLecture() {
    if (!sessionId) return;
    setCheckingFacts(true);
    try {
      const response = await fetch(apiRef.current + "/api/sessions/" + sessionId + "/fact-check", { method: "POST" });
      const data = await response.json() as { detail?: string; factChecks?: FactCheck[] };
      if (!response.ok) throw new Error(data.detail || "Fact-checking failed.");
      setFactChecks(data.factChecks || []);
      setStatus("Fact-check complete · " + (data.factChecks || []).length + " claims");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Fact-checking failed."); }
    finally { setCheckingFacts(false); }
  }

  async function downloadExport(format: "markdown" | "json") {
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
      setStatus("Session export downloaded");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Export failed.");
    }
  }

  return <main className="flex h-screen min-h-[420px] flex-col overflow-hidden bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
    <CaptureHeader
      sessions={sessions} sessionId={sessionId} sourceTitle={sourceTitle} sourceKind={sourceKind}
      recording={recording} activeTab={activeTab} factCount={factChecks.length}
      onSessionChange={(id) => { void loadSession(id); }}
      onTabChange={setActiveTab}
      onCapture={() => { void (recording ? stopAudioCapture() : startAudioCapture()); }}
      captureDisabled={busy || (!recording && !capabilities.deepgram_enabled)}
    />
    <div className="flex items-center gap-2 border-b border-zinc-200 bg-white px-3 py-1.5 text-[10px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950" role="status">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-400"/><span className="min-w-0 truncate">{status}</span>
    </div>
    <div className="min-h-0 flex-1 overflow-hidden">
      {activeTab === "transcript" && <TranscriptFeed entries={transcript} interimText={interimText} recording={recording} packetCount={packetCount} audioStatus={audioStatus} onSave={saveTranscript} onGenerate={generateNotes} canGenerate={Boolean(sessionId && transcript.length && capabilities.deepseek_enabled)} busy={busy} deepgramAvailable={capabilities.deepgram_enabled}/>}
      {activeTab === "notes" && <div className="h-full overflow-auto"><NotesDocument notes={notes} busy={busy} generationText={generationText} onGenerate={generateNotes} canGenerate={Boolean(sessionId && transcript.length && !recording && capabilities.deepseek_enabled)} deepseekAvailable={capabilities.deepseek_enabled}/></div>}
      {activeTab === "fact-checks" && <div className="h-full overflow-auto"><FactCheckList checks={factChecks} busy={checkingFacts} onCheck={factCheckLecture} canCheck={Boolean(sessionId && transcript.length && !recording && !busy && capabilities.tavily_enabled && capabilities.deepseek_enabled)} capabilities={capabilities}/></div>}
    </div>
    <footer className="flex items-center justify-center gap-2 border-t border-zinc-200 bg-white px-3 py-2 font-mono text-[9px] text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950"><span>{sessionId ? "SESSION " + sessionId.slice(0, 8) : "NO SESSION"}</span><span>·</span><span>LOCAL WORKSPACE</span>{sessionId && <><span>·</span><button onClick={() => void downloadExport("markdown")} className="underline underline-offset-2 hover:text-zinc-800 dark:hover:text-zinc-200">MD</button><button onClick={() => void downloadExport("json")} className="underline underline-offset-2 hover:text-zinc-800 dark:hover:text-zinc-200">JSON</button></>}</footer>
  </main>;
}
