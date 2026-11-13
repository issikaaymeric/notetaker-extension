# Study Notes AI — Chrome Extension

A Chrome Manifest V3 learning assistant that captures YouTube captions, stores lecture sessions and transcript chunks in MongoDB Atlas, and generates structured study notes with DeepSeek.

## Phase 1–3 scope

- Manifest V3 extension with popup and side panel.
- React + TypeScript + Vite + Tailwind UI.
- YouTube caption observer that emits newly observed caption segments (captions must be enabled by the user).
- FastAPI backend with MongoDB Atlas persistence.
- DeepSeek-powered summaries, key points, concepts and retrieval-practice questions.

## Architecture

```
Chrome extension (MV3)
  ├─ YouTube content script → caption changes
  ├─ Background service worker → extension lifecycle
  └─ React side panel → session and notes UI
               │ HTTP
               ▼
        FastAPI backend
          ├─ MongoDB Atlas: sessions, transcript_chunks, notes
          └─ DeepSeek Chat Completions API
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

Set `MONGODB_URI` and `DEEPSEEK_API_KEY` in `backend/.env`. Never put either secret in the extension or commit a real `.env` file.

Start the API:

```powershell
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Check `http://127.0.0.1:8000/health`.

### Capture and generate notes

1. Start the backend and load the unpacked extension.
2. Open a YouTube lecture and turn on captions.
3. Open the extension side panel.
4. Open the extension side panel. A session is created automatically when the first caption arrives.
5. Captions are saved incrementally to MongoDB. Choose **Generate study notes** when you are ready.

## MongoDB collections

- `sessions`: one document per lecture/session.
- `transcript_chunks`: one document per caption event, uniquely indexed by `sessionId + chunkId`.
- `notes`: one generated notes document per session, updated on regeneration.

## Session retrieval API

- `GET /api/sessions?limit=20` lists the latest sessions (maximum 100).
- `GET /api/sessions/{session_id}/transcript?limit=2000` retrieves saved transcript chunks (maximum 5,000).

Transcript events are stored separately instead of growing an unbounded array in the session document.

## Current MVP limitations

- YouTube caption selectors can change; the adapter needs testing against real videos and YouTube's live navigation.
- Captions must be enabled manually. This phase does not perform microphone/audio transcription.
- The side panel does not yet include a session-history browser; the backend now exposes session and transcript retrieval endpoints for the next UI iteration.
- Authentication, multi-user authorization, web fact-checking, Meet/Zoom adapters, audio capture, exports and production deployment are later phases.
- The API is intended for local development and is not production-hardened yet.
