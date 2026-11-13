import { useEffect, useMemo, useRef, useState } from "react";
import { BrainCircuit, Captions, FileText, LoaderCircle, Play, RefreshCw, Mic, Square, ShieldCheck } from "lucide-react";
import type { StudyNotes, TranscriptEntry } from "../shared/types";

const DEFAULT_API = "http://localhost:8000";
type CaptionMessage = TranscriptEntry & { sourceUrl?: string; title?: string };
type GenerationEvent =
  | { type: "status"; phase: string; message: string; stats?: { original_characters: number; processed_characters: number; sections: number; truncated: boolean } }
  | { type: "delta"; text: string }
  | { type: "complete"; notes: StudyNotes; metrics: { generation_seconds: number; processed_characters: number; sections: number; truncated: boolean } }
  | { type: "error"; message: string };

export default function App() {
  const [apiBase, setApiBase] = useState(DEFAULT_API);
  const [sessionId, setSessionId] = useState("");
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [notes, setNotes] = useState<StudyNotes | null>(null);
  const [status, setStatus] = useState("Open a YouTube lecture and enable captions.");
  const [busy, setBusy] = useState(false);
  const [generationText, setGenerationText] = useState("");
  const [generationPhase, setGenerationPhase] = useState("");
  const [generationSeconds, setGenerationSeconds] = useState<number | null>(null);\n  const [recording, setRecording] = useState(false);\n  const [audioStatus, setAudioStatus] = useState("");\n  const [factChecks, setFactChecks] = useState<Array<{ id: string; claim: string; verdict: string; explanation: string; confidence: string; sources: Array<{ title: string; url: string; snippet: string }> }>>([]);\n  const [checkingFacts, setCheckingFacts] = useState(false);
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

  async function startAudioCapture() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url) throw new Error("Open the lecture tab before starting audio capture.");
      const response = await fetch(`${apiRef.current}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: tab.title || "Audio lecture", source_url: tab.url })
      });
      if (!response.ok) throw new Error("Could not create an audio session: " + await response.text());
      const session = await response.json() as { id: string };
      sessionRef.current = { sourceUrl: tab.url, id: session.id };
      setSessionId(session.id);
      setTranscript([]);
      setNotes(null);
      seenRef.current.clear();
      const result = await chrome.runtime.sendMessage({
        type: "START_AUDIO_CAPTURE",
        tabId: tab.id,
        sessionId: session.id,
        apiBaseUrl: apiRef.current
      }) as { started: boolean; error?: string };
      if (!result?.started) throw new Error(result?.error || "Could not start tab audio capture.");
      setRecording(true);
      setStatus("Audio capture started · speak or play the lecture.");
    } catch (error) {
      setAudioStatus(error instanceof Error ? error.message : "Audio capture failed.");
    }
  }

  async function stopAudioCapture() {
    await chrome.runtime.sendMessage({ type: "STOP_AUDIO_CAPTURE" });
    setRecording(false);
  }

  async function factCheckLecture() {
    if (!sessionId) return;
    setCheckingFacts(true);
    setFactChecks([]);
    try {
      const response = await fetch(`${apiRef.current}/api/sessions/${sessionId}/fact-check`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Fact-checking failed.");
      setFactChecks(data.factChecks || []);
      setStatus(`Fact-check complete · ${(data.factChecks || []).length} claims reviewed`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Fact-checking failed.");
    } finally {
      setCheckingFacts(false);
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
      setStatus("Wait for captions to arrive before generating notes.");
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
      const response = await fetch(`${apiRef.current}/api/sessions/${sessionId}/generate-notes/stream`, { method: "POST" });
      if (!response.ok || !response.body) throw new Error(await response.text() || "Could not start note generation.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let completed = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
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
            setStatus(`Study notes saved · ${event.metrics.generation_seconds}s`);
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
        <div className="button-row">\n          <button className="button secondary" onClick={recording ? stopAudioCapture : startAudioCapture} disabled={busy}>\n            {recording ? <Square size={16} /> : <Mic size={16} />}\n            {recording ? "Stop audio" : "Record tab audio"}\n          </button>
          <button className="button secondary" onClick={saveTranscript} disabled={busy || !sessionId || !transcript.length}>
            Save pending captions
          </button>
          <button className="button primary" onClick={generateNotes} disabled={busy || !sessionId || !transcriptText}>
            {busy ? <LoaderCircle className="spin" size={17} /> : <BrainCircuit size={17} />}
            {busy ? "Generating notes…" : "Generate study notes"}
          </button>
        </div>
        {audioStatus && <p className="microcopy">{audioStatus}</p>}\n        <p className="microcopy">Audio capture records the active tab only after you start it. Use headphones to avoid capturing unrelated room audio.</p>\n        <p className="microcopy">{sessionId ? `Session: ${sessionId.slice(0, 8)}…` : "A session is created automatically when the first caption arrives."}</p>
        {busy && <div className="generation-panel">
          <div className="generation-heading"><LoaderCircle className="spin" size={15} /><strong>{generationPhase === "generating" ? "Writing your notes" : generationPhase === "saving" ? "Saving notes" : "Preparing transcript"}</strong></div>
          <p className="generation-hint">You can watch the model's response arrive below.</p>
          {generationText && <pre className="generation-preview">{generationText}</pre>}
        </div>}
        {generationSeconds !== null && <p className="microcopy">Last generation: {generationSeconds.toFixed(1)} seconds</p>}
      </section>

      {notes && <section className="notes-card">
        <div className="section-heading"><FileText size={17} /><h2>{notes.title}</h2></div>
        <h3>Summary</h3><p>{notes.summary}</p>
        <h3>Key points</h3><ul>{notes.key_points.map((point, index) => <li key={index}>{point}</li>)}</ul>
        <h3>Concepts</h3>{notes.concepts.map((concept) => <div className="concept" key={concept.term}><strong>{concept.term}</strong><p>{concept.explanation}</p></div>)}
        <h3>Practice questions</h3>{notes.questions.map((item, index) => <div className="question" key={index}><strong>{item.question}</strong><p>{item.answer}</p></div>)}
      </section>}

      {sessionId && transcript.length > 0 && <section className="notes-card">\n        <div className="section-heading"><ShieldCheck size={17} /><h2>Lecture fact-check</h2></div>\n        <p className="muted">Extract verifiable claims and compare them with external sources. AI assessments are research aids, not definitive proof.</p>\n        <button className="button secondary" onClick={factCheckLecture} disabled={checkingFacts || recording || busy}>\n          {checkingFacts ? <LoaderCircle className="spin" size={16} /> : <ShieldCheck size={16} />}\n          {checkingFacts ? "Checking claims…" : "Verify lecture claims"}\n        </button>\n        {factChecks.map((check) => <div className="concept" key={check.id}>\n          <strong>{check.claim}</strong><p><b>{check.verdict}</b> · {check.confidence} confidence</p><p>{check.explanation}</p>\n          {check.sources.map((source, index) => <p key={index}><a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a><br/><span>{source.snippet}</span></p>)}\n        </div>)}\n      </section>}\n\n      <footer><RefreshCw size={13} /> {apiBase} · MongoDB Atlas · DeepSeek</footer>
    </main>
  );
}
