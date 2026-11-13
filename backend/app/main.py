from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
import time
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pymongo import UpdateOne

from .database import connect_database, close_database
from .schemas import SessionCreate, TranscriptBatch, StudyNotes
from .ai import generate_study_notes, prepare_transcript, stream_study_notes


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.db = await connect_database()
    yield
    await close_database()


app = FastAPI(title="Study Notes AI API", version="0.2.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https?://(localhost|127\\.0\\.0\\.1)(:\\d+)?|chrome-extension://.*",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.get("/health")
async def health():
    return {"status": "ok", "service": "study-notes-api", "database": "connected"}


@app.get("/api/sessions")
async def list_sessions(limit: int = Query(default=20, ge=1, le=100)):
    cursor = app.state.db.sessions.find(
        {}, {"_id": 1, "title": 1, "sourceUrl": 1, "createdAt": 1, "updatedAt": 1}
    ).sort("createdAt", -1).limit(limit)
    sessions = await cursor.to_list(length=limit)
    return {
        "sessions": [
            {
                "id": item["_id"],
                "title": item.get("title", "Untitled session"),
                "sourceUrl": item.get("sourceUrl"),
                "createdAt": item["createdAt"].isoformat(),
                "updatedAt": item["updatedAt"].isoformat(),
            }
            for item in sessions
        ]
    }


@app.get("/api/sessions/{session_id}/transcript")
async def get_transcript(session_id: str, limit: int = Query(default=2000, ge=1, le=5000)):
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Session not found.")

    cursor = app.state.db.transcript_chunks.find(
        {"sessionId": session_id},
        {"_id": 0, "chunkId": 1, "text": 1, "timestamp": 1, "videoTime": 1},
    ).sort("timestamp", 1).limit(limit)
    entries = await cursor.to_list(length=limit)
    return {
        "sessionId": session_id,
        "entries": [
            {
                "id": item["chunkId"],
                "text": item["text"],
                "timestamp": int(item["timestamp"].timestamp() * 1000),
                "videoTime": item.get("videoTime"),
            }
            for item in entries
        ],
    }


@app.post("/api/sessions")
async def create_session(payload: SessionCreate):
    now = datetime.now(timezone.utc)
    session_id = str(uuid4())
    document = {
        "_id": session_id,
        "title": payload.title,
        "sourceUrl": payload.source_url,
        "createdAt": now,
        "updatedAt": now,
    }
    await app.state.db.sessions.insert_one(document)
    return {"id": session_id, "title": document["title"], "createdAt": now.isoformat()}


@app.post("/api/sessions/{session_id}/transcript")
async def save_transcript(session_id: str, payload: TranscriptBatch):
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Session not found.")

    now = datetime.now(timezone.utc)
    operations = []
    for entry in payload.entries:
        data = entry.model_dump()
        operations.append(UpdateOne(
            {"sessionId": session_id, "chunkId": data["id"]},
            {"$setOnInsert": {
                "sessionId": session_id,
                "chunkId": data["id"],
                "text": data["text"],
                "timestamp": datetime.fromtimestamp(data["timestamp"] / 1000, timezone.utc),
                "videoTime": data.get("videoTime"),
                "createdAt": now,
            }},
            upsert=True,
        ))
    if operations:
        await app.state.db.transcript_chunks.bulk_write(operations, ordered=False)
    await app.state.db.sessions.update_one(
        {"_id": session_id}, {"$set": {"updatedAt": now}}
    )
    return {"received": len(operations), "deduplicated": True}


async def _load_transcript(session_id: str) -> str:
    cursor = app.state.db.transcript_chunks.find(
        {"sessionId": session_id}, {"_id": 0, "text": 1, "timestamp": 1}
    ).sort("timestamp", 1)
    chunks = await cursor.to_list(length=5000)
    return "\n".join(item["text"] for item in chunks)


async def _persist_notes(session_id: str, notes: StudyNotes) -> dict:
    now = datetime.now(timezone.utc)
    note_document = {
        "sessionId": session_id,
        "notes": notes.model_dump(),
        "updatedAt": now,
    }
    await app.state.db.notes.update_one(
        {"sessionId": session_id}, {"$set": note_document}, upsert=True
    )
    return {"sessionId": session_id, "notes": notes.model_dump(), "updatedAt": now.isoformat()}


@app.post("/api/sessions/{session_id}/generate-notes")
async def create_notes(session_id: str):
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Session not found.")
    transcript = await _load_transcript(session_id)
    if not transcript.strip():
        raise HTTPException(status_code=400, detail="The session has no transcript yet.")
    try:
        notes = await generate_study_notes(transcript)
        return await _persist_notes(session_id, notes)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="AI note generation failed. Check backend logs and DeepSeek configuration.",
        ) from exc


@app.post("/api/sessions/{session_id}/generate-notes/stream")
async def create_notes_stream(session_id: str):
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Session not found.")
    transcript = await _load_transcript(session_id)
    if not transcript.strip():
        raise HTTPException(status_code=400, detail="The session has no transcript yet.")

    async def events():
        started = time.perf_counter()
        prepared, stats = prepare_transcript(transcript)
        yield "data: " + json.dumps({"type": "status", "phase": "preparing", "message": "Preparing lecture transcript", "stats": stats}) + "\n\n"
        output = []
        try:
            yield "data: " + json.dumps({"type": "status", "phase": "generating", "message": "DeepSeek is generating your study notes"}) + "\n\n"
            async for token in stream_study_notes(transcript):
                output.append(token)
                yield "data: " + json.dumps({"type": "delta", "text": token}) + "\n\n"

            notes = StudyNotes.model_validate_json("".join(output))
            yield "data: " + json.dumps({"type": "status", "phase": "saving", "message": "Saving your study notes"}) + "\n\n"
            result = await _persist_notes(session_id, notes)
            metrics = {
                **stats,
                "generation_seconds": round(time.perf_counter() - started, 2),
                "output_characters": len("".join(output)),
            }
            yield "data: " + json.dumps({"type": "complete", "notes": result["notes"], "updatedAt": result["updatedAt"], "metrics": metrics}) + "\n\n"
        except Exception:
            yield "data: " + json.dumps({"type": "error", "message": "AI note generation failed. Check the backend terminal for details."}) + "\n\n"

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
