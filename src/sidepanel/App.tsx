import { useEffect, useMemo, useState } from "react";
import { BookOpen, BrainCircuit, Captions, FileText, LoaderCircle, Play, RefreshCw } from "lucide-react";
import type { StudyNotes, TranscriptEntry } from "../shared/types";

const DEFAULT_API = "http://localhost:8000";

export default function App() {
  const [apiBase, setApiBase] = useState(DEFAULT_API);
  const [sessionId, setSessionId] = useState("");
  const [title, setTitle] = useState("YouTube study session");
  const [sourceUrl, setSourceUrl] = useState("");
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [notes, setNotes] = useState<StudyNotes | null>(null);
  const [status, setStatus] = useState("Connect to a YouTube video and enable captions.");
  const [busy, setBusy] = useState(false);

  const transcriptText = useMemo(() => transcript.map((entry) => entry.text).join("\n"), [transcript]);

  useEffect(() => {
    chrome.storage.local.get(["apiBaseUrl"]).then((data) => {
      if (typeof data.apiBaseUrl === "string") setApiBase(data.apiBaseUrl);
    });
    const listener = (message: { type?: string; payload?: TranscriptEntry & { sourceUrl?: string; title?: string } }) => {
      if (message.type !== "YOUTUBE_TRANSCRIPT_DELTA" || !message.payload) return;
      const entry = message.payload;
      setTranscript((current) => current.some((item) => item.id === entry.id) ? current : [...current, entry]);
      if (entry.sourceUrl) setSourceUrl(entry.sourceUrl);
      if (entry.title) setTitle(entry.title);
      setStatus("Capturing YouTube captions");
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  async function createSession() {
    setBusy(true);
    try {
      const response = await fetch(`${apiBase}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, source_url: sourceUrl })
      });
      if (!response.ok) throw new Error(await response.text());
      const data = await response.json();
      setSessionId(data.id);
      setStatus("Session created. Capture more captions, then save the transcript.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not create session. Is the API running?");
    } finally {
      setBusy(false);
    }
  }

  async function persistTranscript() {
    if (!sessionId || transcript.length === 0) return;
    for (let offset = 0; offset < transcript.length; offset += 200) {
      const batch = transcript.slice(offset, offset + 200);
      const response = await fetch(`${apiBase}/api/sessions/${sessionId}/transcript`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: batch })
      });
      if (!response.ok) throw new Error(await response.text());
    }
  }

  async function saveTranscript() {
    setBusy(true);
    try {
      await persistTranscript();
      setStatus("Transcript saved to MongoDB.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Transcript save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function generateNotes() {
    if (!sessionId) {
      setStatus("Create a session before generating notes.");
      return;
    }
    setBusy(true);
    try {
      await persistTranscript();
      const response = await fetch(`${apiBase}/api/sessions/${sessionId}/generate-notes`, { method: "POST" });
      if (!response.ok) throw new Error(await response.text());
      const data = await response.json();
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
          {transcript.length ? transcript.slice(-30).map((entry) => (
            <p key={entry.id}><span>{new Date(entry.timestamp).toLocaleTimeString()}</span>{entry.text}</p>
          )) : <div className="empty-state"><Play size={20} /><p>Open a YouTube lecture and turn on captions.</p></div>}
        </div>
        <div className="button-row">
          <button className="button secondary" onClick={createSession} disabled={busy || !sourceUrl}>
            <BookOpen size={16} /> Create session
          </button>
          <button className="button secondary" onClick={saveTranscript} disabled={busy || !sessionId || !transcript.length}>
            Save transcript
          </button>
        </div>
        <button className="button primary full" onClick={generateNotes} disabled={busy || !sessionId || !transcriptText}>
          {busy ? <LoaderCircle className="spin" size={17} /> : <BrainCircuit size={17} />}
          Generate study notes
        </button>
      </section>

      {notes && <section className="notes-card">
        <div className="section-heading"><FileText size={17} /><h2>{notes.title}</h2></div>
        <h3>Summary</h3><p>{notes.summary}</p>
        <h3>Key points</h3><ul>{notes.key_points.map((point, index) => <li key={index}>{point}</li>)}</ul>
        <h3>Concepts</h3>{notes.concepts.map((concept) => <div className="concept" key={concept.term}><strong>{concept.term}</strong><p>{concept.explanation}</p></div>)}
        <h3>Practice questions</h3>{notes.questions.map((item, index) => <div className="question" key={index}><strong>{item.question}</strong><p>{item.answer}</p></div>)}
      </section>}

      <footer><RefreshCw size={13} /> Local MVP · MongoDB Atlas · DeepSeek</footer>
    </main>
  );
}