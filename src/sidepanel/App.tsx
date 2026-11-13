import { useEffect, useMemo, useRef, useState } from "react";
import { BrainCircuit, Captions, FileText, LoaderCircle, Play, RefreshCw } from "lucide-react";
import type { StudyNotes, TranscriptEntry } from "../shared/types";

const DEFAULT_API = "http://localhost:8000";
type CaptionMessage = TranscriptEntry & { sourceUrl?: string; title?: string };

export default function App() {
  const [apiBase, setApiBase] = useState(DEFAULT_API);
  const [sessionId, setSessionId] = useState("");
  const [title, setTitle] = useState("YouTube study session");
  const [sourceUrl, setSourceUrl] = useState("");
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [notes, setNotes] = useState<StudyNotes | null>(null);
  const [status, setStatus] = useState("Open a YouTube lecture and enable captions.");
  const [busy, setBusy] = useState(false);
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
        setApiBase(data.apiBaseUrl);
      }
    });

    const listener = (message: { type?: string; payload?: CaptionMessage }) => {
      if (message.type !== "YOUTUBE_TRANSCRIPT_DELTA" || !message.payload) return;
      const entry = message.payload;
      if (seenRef.current.has(entry.id)) return;
      seenRef.current.add(entry.id);

      setTranscript((current) => [...current, entry]);
      if (entry.sourceUrl) setSourceUrl(entry.sourceUrl);
      if (entry.title) setTitle(entry.title);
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
      const response = await fetch(`${apiRef.current}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: sessionTitle, source_url: url })
      });
      if (!response.ok) throw new Error(`Session creation failed: ${response.status} ${await response.text()}`);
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
          const response = await fetch(`${apiRef.current}/api/sessions/${id}/transcript`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ entries: [entry] })
          });
          if (!response.ok) throw new Error(`Transcript save failed: ${response.status} ${await response.text()}`);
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
      setStatus("Wait for captions to arrive before generating notes.");
      return;
    }
    setBusy(true);
    try {
      await saveQueueRef.current;
      const response = await fetch(`${apiRef.current}/api/sessions/${sessionId}/generate-notes`, { method: "POST" });
      if (!response.ok) throw new Error(await response.text());
      const data = await response.json() as { notes: StudyNotes };
      setNotes(data.notes);
      setStatus("Study notes generated and saved.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Note generation failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-mark"><BrainCircuit size={20} /></div>
        <div><p className="eyebrow">YOUR LEARNING COPILOT</p><h1>Study Notes AI</h1></div>
      </header>

      <section className="source-card">
        <div className="section-heading"><Captions size={17} /><h2>Live transcript</h2></div>
        <p className="muted">{status}</p>
        <div className="transcript-box">
          {transcript.length ? transcript.slice(-40).map((entry) => (
            <p key={entry.id}><span>{new Date(entry.timestamp).toLocaleTimeString()}</span>{entry.text}</p>
          )) : <div className="empty-state"><Play size={20} /><p>Open a YouTube lecture and turn on captions.</p></div>}
        </div>
        <div className="button-row">
          <button className="button secondary" onClick={saveTranscript} disabled={busy || !sessionId || !transcript.length}>
            Save pending captions
          </button>
          <button className="button primary" onClick={generateNotes} disabled={busy || !sessionId || !transcriptText}>
            {busy ? <LoaderCircle className="spin" size={17} /> : <BrainCircuit size={17} />}
            Generate study notes
          </button>
        </div>
        <p className="microcopy">{sessionId ? `Session: ${sessionId.slice(0, 8)}…` : "A session is created automatically when the first caption arrives."}</p>
      </section>

      {notes && <section className="notes-card">
        <div className="section-heading"><FileText size={17} /><h2>{notes.title}</h2></div>
        <h3>Summary</h3><p>{notes.summary}</p>
        <h3>Key points</h3><ul>{notes.key_points.map((point, index) => <li key={index}>{point}</li>)}</ul>
        <h3>Concepts</h3>{notes.concepts.map((concept) => <div className="concept" key={concept.term}><strong>{concept.term}</strong><p>{concept.explanation}</p></div>)}
        <h3>Practice questions</h3>{notes.questions.map((item, index) => <div className="question" key={index}><strong>{item.question}</strong><p>{item.answer}</p></div>)}
      </section>}

      <footer><RefreshCw size={13} /> {apiBase} · MongoDB Atlas · DeepSeek</footer>
    </main>
  );
}
