# Notetaker — Chrome Extension

A Chrome Manifest V3 learning assistant that captures YouTube captions or user-initiated tab audio, stores lecture sessions and transcripts in MongoDB Atlas, generates structured study notes with DeepSeek, and checks factual claims against external search evidence.

## Phase 1–3 — Core study assistant

- Manifest V3 extension with popup and side panel.
- React + TypeScript + Vite + Tailwind UI.
- YouTube caption observer (captions must be enabled by the user).
- FastAPI backend with MongoDB Atlas persistence.
- DeepSeek-powered summaries, key points, concepts and retrieval-practice questions.
- Incremental transcript saving and streamed note generation.

## Phase 4 — Real-time tab-audio transcription

- User explicitly starts and stops capture from the side panel.
- Chrome `tabCapture` obtains audio from the active tab; an offscreen document processes it.
- Audio is converted to mono 16 kHz PCM and streamed to the backend over WebSocket.
- FastAPI proxies the audio stream to Deepgram and forwards interim/final transcript events.
- Final transcript segments are saved to MongoDB as they arrive.
- Audio capture requires a Deepgram API key on the backend.

The extension captures audio playing inside the selected Chrome tab, not microphone input. No microphone permission is requested. The user must start capture intentionally. For Google Meet or Zoom, open the meeting in a regular Chrome tab and start capture while that tab is active. The desktop Zoom application and audio from other applications are not captured. Browser-protected pages (such as `chrome://` pages) cannot be captured.

## Phase 5 — Intelligent fact-checking

- DeepSeek extracts up to five externally verifiable claims from the saved lecture transcript.
- Tavily searches for evidence for each claim.
- DeepSeek assesses each claim as supported, contradicted, mixed, or unverified, with a confidence label and explanation.
- Search result titles, snippets and source URLs are stored in MongoDB's `fact_checks` collection and displayed in the side panel.

Fact-check results are research aids, not definitive proof. Review the linked source material before relying on an assessment.

## Architecture

```
Chrome MV3 extension
  ├─ YouTube content script → captions
  ├─ Background service worker → tabCapture + lifecycle
  ├─ Offscreen document → PCM audio → backend WebSocket
  └─ React side panel → transcript, notes, fact-checks
                 │ HTTP + WebSocket
                 ▼
FastAPI backend
  ├─ MongoDB Atlas: sessions, transcript_chunks, notes, fact_checks
  ├─ DeepSeek: notes + claim extraction/assessment
  └─ Deepgram: live speech-to-text
      Tavily: web search evidence
```

## Run locally

### Extension

Requirements: Node.js 20+ and npm.

```powershell
npm install
npm run build
```

In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select this repository's `dist` directory.

### Backend

Requirements: Python 3.11+ and a MongoDB Atlas cluster with a database user and network access configured.

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Set the following values in `backend/.env`:

- `MONGODB_URI` and `DEEPSEEK_API_KEY` are required for the core app.
- `DEEPGRAM_API_KEY` is required for Phase 4 live audio transcription.
- `TAVILY_API_KEY` is required for Phase 5 web fact-checking.

Never put provider secrets in the extension or commit a real `.env` file.

Start the API:

```powershell
uvicorn app.main:app --reload --reload-dir app --host 127.0.0.1 --port 8000
```

Check `http://127.0.0.1:8000/health`.

## API

- `GET /health`
- `GET /api/sessions?limit=20`
- `POST /api/sessions`
- `GET /api/sessions/{session_id}/transcript?limit=2000`
- `POST /api/sessions/{session_id}/transcript`
- `POST /api/sessions/{session_id}/generate-notes`
- `POST /api/sessions/{session_id}/generate-notes/stream`
- `WS /ws/audio/{session_id}` — live PCM audio transcription
- `POST /api/sessions/{session_id}/fact-check`
- `GET /api/sessions/{session_id}/fact-checks`

## MongoDB collections

- `sessions`: one document per lecture/session.
- `transcript_chunks`: caption/audio transcript segments, uniquely indexed by `sessionId + chunkId`.
- `notes`: generated notes, updated on regeneration.
- `fact_checks`: extracted claims, verdicts, confidence, explanations and source evidence.

## Current limitations

- Audio transcription and web fact-checking require their respective provider API keys.
- Audio capture is tab audio, not microphone capture; Meet/Zoom support depends on capturing their browser tab. The meeting must be running in the active Chrome tab; the desktop Zoom app is outside the extension's capture scope.
- Deepgram and Tavily calls have provider usage costs/limits.
- Claim extraction is capped at five claims per request to control latency and API usage.
- YouTube caption selectors can change and need continued testing.
- Authentication, per-user authorization, export formats and production deployment remain future hardening work.

## Production hardening (0.2.0)

### Backend contracts

- `GET /api/capabilities` returns `deepgram_enabled`, `tavily_enabled`, and `deepseek_enabled` without exposing provider credentials.
- `GET /api/sessions/{session_id}/notes` restores persisted notes.
- `GET /api/sessions/{session_id}/export?format=markdown|json` downloads notes, transcript, and fact-check citations.
- Transcript requests are validated and bounded. AI operations have per-session hourly limits.
- Fact-check results are idempotently cached by the SHA-256 digest of the transcript.
- DeepSeek notes use hierarchical map/reduce over the complete transcript, followed by strict Pydantic validation.
- Fact-check verdicts are restricted to `supported`, `contradicted`, `mixed`, or `unverified`; assessment prompts may use only returned Tavily snippets.
- Deepgram final segments are buffered and bulk-written to MongoDB. The WebSocket proxy handles client heartbeats, provider keepalives, finalization, task cancellation, and writer cleanup.

### MV3 audio behavior

The offscreen document owns the media stream and WebSocket so the service worker can restart without owning the capture lifecycle. It reconnects with bounded exponential backoff and retains up to approximately five seconds of PCM while reconnecting. Audio is captured from the active browser tab, not the microphone.

### Backend environment

Copy `backend/.env.example` and configure the required values in Render. New guardrail settings are optional and have defaults:

| Variable | Default | Purpose |
|---|---:|---|
| `MAX_TRANSCRIPT_CHARS` | `600000` | Maximum transcript size loaded for AI processing |
| `MAX_FACT_CHECK_CHARS` | `120000` | Maximum fact-check input |
| `MAX_FACT_CHECK_CLAIMS` | `5` | Maximum claims searched per run |
| `TRANSCRIPT_WRITE_BATCH_SIZE` | `20` | MongoDB write-behind batch size |
| `TRANSCRIPT_WRITE_FLUSH_SECONDS` | `1.0` | Maximum normal write-behind delay |
| `AI_REQUEST_TIMEOUT_SECONDS` | `120` | DeepSeek request timeout |

### Deployment verification

After pulling the latest branch, run `npm ci` and `npm run build` in the extension root. For the backend, run `python -m compileall -q backend/app` and exercise the REST/WebSocket flows against a staging MongoDB database before promoting the Render deployment.

**Production security note:** session IDs currently function as bearer identifiers and the API does not yet have user authentication/authorization. Do not expose private lecture data to untrusted clients until an identity layer and per-user ownership checks are added. CORS is not an authentication boundary.
