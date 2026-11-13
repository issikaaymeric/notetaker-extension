import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, AudioLines, BookOpen, Captions, CheckCircle2, ChevronDown, FileText, LoaderCircle, ShieldCheck, Square } from "lucide-react";
import type { StudyNotes, TranscriptEntry } from "../shared/types";

const DEFAULT_API = "https://notetaker-extension.onrender.com";
type CaptionMessage = TranscriptEntry & { sourceUrl?: string; title?: string };
type FactCheck = {
  id: string;
  claim: string;
  verdict: string;
  explanation: string;
  confidence: string;
  sources: Array<{ title: string; url: string; snippet: string }>;
};
type GenerationEvent =
  | { type: "status"; phase: string; message: string; stats?: { original_characters: number; processed_characters: number; sections: number; truncated: boolean } }
  | { type: "delta"; text: string }
  | { type: "complete"; notes: StudyNotes; metrics: { generation_seconds: number; processed_characters: number; sections: number; truncated: boolean } }
  | { type: "error"; message: string };

export default function App() {
  const [sessionId, setSessionId] = useState("");
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [notes, setNotes] = useState<StudyNotes | null>(null);
  const [status, setStatus] = useState("Open a lecture tab, then enable captions or capture tab audio.");
  const [busy, setBusy] = useState(false);
  const [generationText, setGenerationText] = useState("");
  const [generationPhase, setGenerationPhase] = useState("");
  const [generationSeconds, setGenerationSeconds] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [activeTab, setActiveTab] = useState<"notes" | "transcript" | "verify">("notes");
  const [sourceTitle, setSourceTitle] = useState("Waiting for a source");
  const [audioStatus, setAudioStatus] = useState("");
  const [factChecks, setFactChecks] = useState<FactCheck[]>([]);
  const [checkingFacts, setCheckingFacts] = useState(false);
  const apiRef = useRef(DEFAULT_API);
  const sessionRef = useRef<{ sourceUrl: string; id: string } | null>(null);
  const sessionPromiseRef = useRef<{ sourceUrl: string; promise: Promise<string> } | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const seenRef = useRef(new Set<string>());

  const transcriptText = useMemo(() => transcript.map((entry) => entry.text).join("\n"), [transcript]);

  useEffect(() => {
    chrome.storage.local.get(["apiBaseUrl"]).then((data) => {
      if (typeof data.apiBaseUrl === "string") {
        apiRef.current = data.apiBaseUrl;
      }
    });

    const listener = (message: { type?: string; payload?: any; message?: string }) => {
      if (message.type === "AUDIO_CAPTURE_STATUS") {
        const nextStatus = message.message || "";
        setAudioStatus(nextStatus);
        if (/stopped|failed|not configured|closed|error/i.test(nextStatus)) setRecording(false);
        return;
      }

      if (message.type === "AUDIO_TRANSCRIPT" && message.payload) {
        const audio = message.payload as { text: string; is_final: boolean; timestamp: number; id?: string };
        setSourceTitle((current) => current === "Waiting for a source" ? "Tab audio" : current);
        if (audio.is_final && audio.id && !seenRef.current.has(audio.id)) {
          seenRef.current.add(audio.id);
          setTranscript((current) => [...current, {
            id: audio.id as string,
            text: audio.text,
            timestamp: audio.timestamp
          }]);
          setStatus("Live audio transcript · saved to MongoDB");
          setNotes(null);
        } else if (!audio.is_final) {
          setAudioStatus("Listening: " + audio.text);
        }
        return;
      }

      if (message.type !== "YOUTUBE_TRANSCRIPT_DELTA" || !message.payload) return;
      const entry = message.payload as CaptionMessage;
      if (entry.title) setSourceTitle(entry.title);
      if (seenRef.current.has(entry.id)) return;
      seenRef.current.add(entry.id);
      setTranscript((current) => [...current, entry]);
      setStatus("Caption detected · saving to MongoDB…");
      setNotes(null);

      if (entry.sourceUrl) {
        void ensureSession(entry.sourceUrl, entry.title || "YouTube study session")
          .then((id) => enqueueSave(id, entry))
          .then(() => setStatus("Live capture · transcript saved to MongoDB"))
          .catch((error: unknown) => {
            setStatus(error instanceof Error ? error.message : "Automatic transcript saving failed.");
          });
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  async function ensureSession(url: string, sessionTitle: string): Promise<string> {
    if (sessionRef.current?.sourceUrl === url) return sessionRef.current.id;
    if (sessionPromiseRef.current?.sourceUrl === url) return sessionPromiseRef.current.promise;

    const promise = (async () => {
      const response = await fetch(apiRef.current + "/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: sessionTitle, source_url: url })
      });
      if (!response.ok) throw new Error("Session creation failed: " + response.status + " " + await response.text());
      const data = await response.json() as { id: string };
      sessionRef.current = { sourceUrl: url, id: data.id };
      setSessionId(data.id);
      setStatus("Session created · saving captions automatically");
      return data.id;
    })();

    sessionPromiseRef.current = { sourceUrl: url, promise };
    try {
      return await promise;
    } finally {
      if (sessionPromiseRef.current?.promise === promise) sessionPromiseRef.current = null;
    }
  }

  function enqueueSave(id: string, entry: TranscriptEntry): Promise<void> {
    const task = saveQueueRef.current.then(async () => {
      let lastError: Error | null = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const response = await fetch(apiRef.current + "/api/sessions/" + id + "/transcript", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ entries: [entry] })
          });
          if (!response.ok) throw new Error("Transcript save failed: " + response.status + " " + await response.text());
          lastError = null;
          break;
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
      if (tab?.id === undefined || !tab.url) throw new Error("Open the lecture tab before starting audio capture.");
      if (!tab.url.startsWith("https://") && !tab.url.startsWith("http://")) throw new Error("Chrome can capture audio only from a regular website tab. Open the lecture in its browser tab first.");
      const response = await fetch(apiRef.current + "/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: tab.title || "Audio lecture", source_url: tab.url })
      });
      if (!response.ok) throw new Error("Could not create an audio session: " + await response.text());
      const session = await response.json() as { id: string };
      sessionRef.current = { sourceUrl: tab.url, id: session.id };
      setSessionId(session.id);
      setSourceTitle(tab.title || "Tab audio");
      setActiveTab("transcript");
      setTranscript([]);
      setNotes(null);
      setFactChecks([]);
      seenRef.current.clear();

      const result = await chrome.runtime.sendMessage({
        type: "START_AUDIO_CAPTURE",
        tabId: tab.id,
        sessionId: session.id,
        apiBaseUrl: apiRef.current
      }) as { started: boolean; error?: string };
      if (!result?.started) throw new Error(result?.error || "Could not start tab audio capture.");
      setRecording(true);
      setStatus("Capturing this tab’s audio · live transcription initializing.");
    } catch (error) {
      setAudioStatus(error instanceof Error ? error.message : "Audio capture failed.");
      setRecording(false);
    }
  }

  async function stopAudioCapture() {
    try {
      await chrome.runtime.sendMessage({ type: "STOP_AUDIO_CAPTURE" });
    } finally {
      setRecording(false);
      setAudioStatus("Audio capture stopped.");
    }
  }

  async function saveTranscript() {
    if (!sessionId) return;
    setBusy(true);
    try {
      await saveQueueRef.current;
      setStatus("All queued captions have been saved.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Transcript save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function generateNotes() {
    if (!sessionId || transcript.length === 0) {
      setStatus("Wait for captions or audio transcription before generating notes.");
      return;
    }
    setBusy(true);
    setNotes(null);
    setGenerationText("");
    setGenerationPhase("preparing");
    setGenerationSeconds(null);
    setStatus("Preparing your lecture transcript…");

    try {
      await saveQueueRef.current;
      const response = await fetch(apiRef.current + "/api/sessions/" + sessionId + "/generate-notes/stream", { method: "POST" });
      if (!response.ok || !response.body) throw new Error(await response.text() || "Could not start note generation.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let completed = false;

      while (true) {
        const result = await reader.read();
        if (result.done) break;
        buffer += decoder.decode(result.value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";
        for (const rawEvent of events) {
          const dataLine = rawEvent.split("\n").find((line) => line.startsWith("data:"));
          if (!dataLine) continue;
          const event = JSON.parse(dataLine.slice(5).trim()) as GenerationEvent;
          if (event.type === "status") {
            setGenerationPhase(event.phase);
            setStatus(event.message);
          } else if (event.type === "delta") {
            setGenerationText((current) => current + event.text);
          } else if (event.type === "complete") {
            completed = true;
            setNotes(event.notes);
            setGenerationSeconds(event.metrics.generation_seconds);
            setGenerationPhase("complete");
            setStatus("Study notes saved · " + event.metrics.generation_seconds + "s");
          } else if (event.type === "error") {
            throw new Error(event.message);
          }
        }
      }
      if (!completed) throw new Error("The generation stream ended before notes were completed. Please retry.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Note generation failed.");
      setGenerationPhase("error");
    } finally {
      setBusy(false);
    }
  }

  async function factCheckLecture() {
    if (!sessionId) return;
    setCheckingFacts(true);
    setFactChecks([]);
    try {
      const response = await fetch(apiRef.current + "/api/sessions/" + sessionId + "/fact-check", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Fact-checking failed.");
      setFactChecks(data.factChecks || []);
      setStatus("Fact-check complete · " + (data.factChecks || []).length + " claims reviewed");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Fact-checking failed.");
    } finally {
      setCheckingFacts(false);
    }
  }

  const tabs = [
    { id: "notes" as const, label: "Notes", icon: FileText },
    { id: "transcript" as const, label: "Transcript", icon: Captions },
    { id: "verify" as const, label: "Verify", icon: ShieldCheck }
  ];

  return (
    <main className="app-shell">
      <header className="floating-header">
        <div className="header-topline">
          <div className="app-identity">
            <div className="app-icon"><BookOpen size={17} strokeWidth={1.8} /></div>
            <div className="source-identity">
              <span className="eyebrow">STUDY NOTES</span>
              <h1 title={sourceTitle}>{sourceTitle}</h1>
            </div>
          </div>
          <div className="capture-state" aria-live="polite">
            <span className={recording ? "recording-dot is-recording" : "recording-dot"} />
            <span>{recording ? "Capturing tab audio" : sessionId ? "Session active" : "Ready"}</span>
          </div>
        </div>
        <nav className="segmented-tabs" aria-label="Study workspace">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={activeTab === id ? "segment is-active" : "segment"}
              onClick={() => setActiveTab(id)}
              aria-current={activeTab === id ? "page" : undefined}
            >
              <Icon size={14} strokeWidth={1.8} />
              <span>{label}</span>
              {id === "verify" && factChecks.length > 0 && <span className="tab-count">{factChecks.length}</span>}
            </button>
          ))}
        </nav>
      </header>

      <div className="workspace-status" role="status">
        <span className="status-mark" />
        <span>{status}</span>
      </div>

      {activeTab === "notes" && (
        <section className="workspace-view notes-view">
          {notes ? (
            <article className="paper">
              <div className="paper-meta">LECTURE NOTES</div>
              <h2 className="notes-title">{notes.title}</h2>
              <section className="note-section">
                <h3>Summary</h3>
                <p className="reading-copy">{notes.summary}</p>
              </section>
              <section className="note-section">
                <h3>Key points</h3>
                <ul className="reading-list">{notes.key_points.map((point, index) => <li key={index}>{point}</li>)}</ul>
              </section>
              <section className="note-section">
                <h3>Concepts</h3>
                {notes.concepts.map((concept) => (
                  <div className="definition" key={concept.term}>
                    <h4>{concept.term}</h4>
                    <p>{concept.explanation}</p>
                  </div>
                ))}
              </section>
              <section className="note-section">
                <h3>Practice questions</h3>
                {notes.questions.map((item, index) => (
                  <details className="practice-item" key={index}>
                    <summary>{item.question}<ChevronDown size={15} /></summary>
                    <p>{item.answer}</p>
                  </details>
                ))}
              </section>
              {generationSeconds !== null && <p className="note-footnote">Created in {generationSeconds.toFixed(1)} seconds</p>}
            </article>
          ) : (
            <div className="empty-paper">
              <div className="empty-glyph"><FileText size={22} strokeWidth={1.5} /></div>
              <h2>Your notes will appear here</h2>
              <p>Capture a lecture, then turn its transcript into a clear set of study notes.</p>
              <button className="action-button primary-action" onClick={() => setActiveTab("transcript")} disabled={!transcript.length && !sessionId}>
                View transcript <span aria-hidden="true">→</span>
              </button>
            </div>
          )}
          {busy && (
            <div className="progress-sheet" aria-live="polite">
              <div className="progress-title"><LoaderCircle className="spin" size={15} /><strong>{generationPhase === "generating" ? "Writing notes" : generationPhase === "saving" ? "Saving notes" : "Preparing transcript"}</strong></div>
              <p>{status}</p>
              {generationText && <pre className="generation-preview">{generationText}</pre>}
            </div>
          )}
          {transcript.length > 0 && !notes && !busy && (
            <button className="action-button primary-action wide-action" onClick={generateNotes} disabled={!sessionId || recording}>
              <FileText size={15} /> Create notes
            </button>
          )}
        </section>
      )}

      {activeTab === "transcript" && (
        <section className="workspace-view transcript-view">
          <div className="view-heading">
            <div><span className="eyebrow">LIVE CAPTURE</span><h2>Transcript</h2></div>
            <span className="entry-count">{transcript.length} {transcript.length === 1 ? "line" : "lines"}</span>
          </div>
          <div className="capture-actions">
            <button className={recording ? "action-button stop-action" : "action-button primary-action"} onClick={recording ? stopAudioCapture : startAudioCapture} disabled={busy}>
              {recording ? <Square size={14} /> : <AudioLines size={15} />}
              {recording ? "Stop capture" : "Capture tab audio"}
            </button>
            <button className="action-button quiet-action" onClick={saveTranscript} disabled={busy || !sessionId || !transcript.length}>
              Save
            </button>
            <button className="action-button quiet-action" onClick={generateNotes} disabled={busy || recording || !sessionId || !transcriptText}>
              {busy ? <LoaderCircle className="spin" size={14} /> : <FileText size={14} />}
              Notes
            </button>
          </div>
          {audioStatus && <p className="inline-status">{audioStatus}</p>}
          <p className="privacy-note"><strong>Tab audio only.</strong> Captures sound playing in this Chrome tab, not your microphone. For Google Meet or Zoom, keep the meeting open in this tab before starting. The desktop Zoom app is not captured.</p>
          <div className="transcript-paper" aria-live="polite">
            {transcript.length ? transcript.slice(-80).map((entry) => (
              <p className="transcript-line" key={entry.id}>
                <time>{new Date(entry.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
                <span>{entry.text}</span>
              </p>
            )) : (
              <div className="empty-transcript">
                <Captions size={21} strokeWidth={1.5} />
                <p>Waiting for captions</p>
                <span>Open a lecture and enable captions, or start tab audio recording.</span>
              </div>
            )}
          </div>
          <p className="session-reference">{sessionId ? "Session " + sessionId.slice(0, 8) : "A session is created when the first caption arrives."}</p>
        </section>
      )}

      {activeTab === "verify" && (
        <section className="workspace-view verify-view">
          <div className="view-heading">
            <div><span className="eyebrow">SOURCE REVIEW</span><h2>Fact Check</h2></div>
            {factChecks.length > 0 && <span className="entry-count">{factChecks.length} claims</span>}
          </div>
          <p className="view-intro">Review claims from this lecture alongside supporting sources. Treat assessments as a starting point for research.</p>
          <button className="action-button quiet-action verify-action" onClick={factCheckLecture} disabled={!sessionId || checkingFacts || recording || busy || !transcript.length}>
            {checkingFacts ? <LoaderCircle className="spin" size={15} /> : <ShieldCheck size={15} />}
            {checkingFacts ? "Checking claims…" : "Check lecture claims"}
          </button>
          {factChecks.length ? (
            <div className="fact-list">
              {factChecks.map((check) => (
                <details className="fact-callout" key={check.id}>
                  <summary>
                    <span className="fact-symbol"><AlertTriangle size={15} strokeWidth={1.8} /></span>
                    <span className="fact-summary">
                      <strong>{check.claim}</strong>
                      <small>{check.verdict} <span>·</span> {check.confidence} confidence</small>
                    </span>
                    <ChevronDown className="fact-chevron" size={15} />
                  </summary>
                  <div className="fact-detail">
                    <p>{check.explanation}</p>
                    {check.sources.map((source, index) => (
                      <a className="source-link" key={index} href={source.url} target="_blank" rel="noreferrer">
                        <span>{source.title || source.url}</span>
                        {source.snippet && <small>{source.snippet}</small>}
                      </a>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          ) : (
            <div className="empty-verify">
              <CheckCircle2 size={21} strokeWidth={1.5} />
              <p>No claims reviewed yet</p>
              <span>Capture some lecture content, then check its verifiable claims.</span>
            </div>
          )}
        </section>
      )}

      <footer className="app-footer">
        <span>{sessionId ? "Saved to your study library" : "Your study workspace"}</span>
        <span className="footer-separator">·</span>
        <span>Private by design</span>
      </footer>
    </main>
  );
}
