from contextlib import asynccontextmanager
import hashlib
import logging
import asyncio
from datetime import datetime, timezone
import json
import time
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, Response
from pymongo import UpdateOne
from pymongo.errors import DuplicateKeyError
from pymongo import ReturnDocument
import websockets

from .database import connect_database, close_database
from .schemas import SessionCreate, TranscriptBatch, StudyNotes
from .ai import generate_study_notes, prepare_transcript, stream_study_notes
from .config import settings
from .fact_check import fact_check_session

logger = logging.getLogger(__name__)
active_audio_sessions: set[str] = set()


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.db = await connect_database()
    yield
    await close_database()


app = FastAPI(title="Study Notes AI API", version="0.2.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?|chrome-extension://.*",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.get("/health")
async def health():
    try:
        await app.state.db.command("ping")
        return {"status": "ok", "service": "study-notes-api", "database": "connected"}
    except Exception:
        logger.exception("Database health check failed")
        raise HTTPException(status_code=503, detail="Database unavailable.")


@app.get("/api/capabilities")
async def capabilities():
    """Expose optional provider availability without leaking credentials."""
    return {
        "deepgram_enabled": bool(settings.deepgram_api_key),
        "tavily_enabled": bool(settings.tavily_api_key),
        "deepseek_enabled": bool(settings.deepseek_api_key),
        "deepgram": bool(settings.deepgram_api_key),
        "tavily": bool(settings.tavily_api_key),
    }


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




async def _enforce_ai_rate_limit(session_id: str, operation: str, limit: int):
    now = datetime.now(timezone.utc)
    bucket = now.strftime("%Y%m%d%H")
    key = f"{session_id}:{operation}:{bucket}"
    record = await app.state.db.ai_rate_limits.find_one_and_update(
        {"_id": key},
        {"$inc": {"count": 1}, "$setOnInsert": {"sessionId": session_id, "operation": operation, "createdAt": now}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    if record and record.get("count", 0) > limit:
        raise HTTPException(status_code=429, detail=f"Rate limit reached for {operation}. Try again next hour.")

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
    chunks: list[str] = []
    total_chars = 0
    async for item in cursor:
        chunk_text = item.get("text", "")
        total_chars += len(chunk_text)
        if total_chars > settings.max_transcript_chars:
            raise HTTPException(
                status_code=413,
                detail=f"Transcript exceeds the configured {settings.max_transcript_chars:,}-character processing limit. Export or split the lecture into sessions.",
            )
        chunks.append(chunk_text)
    return "\n".join(chunks)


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


@app.get("/api/sessions/{session_id}/export")
async def export_session(session_id: str, format: str = Query(default="markdown", pattern="^(markdown|json)$")):
    session = await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 0})
    if not session:
        raise HTTPException(status_code=404, detail="Session not found.")
    cursor = app.state.db.transcript_chunks.find(
        {"sessionId": session_id}, {"_id": 0, "chunkId": 1, "text": 1, "timestamp": 1, "videoTime": 1}
    ).sort("timestamp", 1)
    transcript = await cursor.to_list(length=20_000)
    note_doc = await app.state.db.notes.find_one({"sessionId": session_id}, {"_id": 0})
    checks = await app.state.db.fact_checks.find({"sessionId": session_id}, {"_id": 0}).sort("checkedAt", -1).to_list(length=500)

    def json_safe(value):
        if isinstance(value, datetime):
            return value.isoformat()
        if isinstance(value, dict):
            return {key: json_safe(item) for key, item in value.items()}
        if isinstance(value, list):
            return [json_safe(item) for item in value]
        return value

    payload = {
        "session": json_safe(session),
        "transcript": json_safe(transcript),
        "notes": json_safe((note_doc or {}).get("notes")),
        "fact_checks": json_safe(checks),
    }
    if format == "json":
        body = json.dumps(payload, ensure_ascii=False, indent=2)
        media_type, filename = "application/json; charset=utf-8", f"notetaker-{session_id}.json"
    else:
        lines = [f"# {session.get('title', 'Lecture notes')}", "", f"Source: {session.get('sourceUrl', '')}", ""]
        notes = payload["notes"]
        if notes:
            lines.extend(["## Study notes", "", "### Summary", "", notes.get("summary", ""), "", "### Key points", ""])
            lines.extend(f"- {point}" for point in notes.get("key_points", []))
            lines.extend(["", "### Concepts", ""])
            for concept in notes.get("concepts", []):
                lines.extend([f"#### {concept.get('term', '')}", "", concept.get("explanation", ""), ""])
            lines.extend(["### Retrieval practice", ""])
            for question in notes.get("questions", []):
                lines.extend([f"**Q: {question.get('question', '')}**", "", f"A: {question.get('answer', '')}", ""])
        lines.extend(["## Transcript", ""])
        for item in payload["transcript"]:
            lines.append(f"- [{item.get('timestamp', '')}] {item.get('text', '')}")
        lines.extend(["", "## Fact-checks", ""])
        for check in payload["fact_checks"]:
            lines.extend([f"### {check.get('claim', '')}", "", f"Verdict: {check.get('verdict', 'unverified')} · Confidence: {check.get('confidence', 'low')}", "", check.get("explanation", ""), ""])
            for source in check.get("sources", []):
                lines.append(f"- [{source.get('title') or source.get('url')}]({source.get('url')}) — {source.get('snippet', '')}")
        body = "\n".join(lines)
        media_type, filename = "text/markdown; charset=utf-8", f"notetaker-{session_id}.md"
    return Response(content=body, media_type=media_type, headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "no-store",
    })


@app.get("/api/sessions/{session_id}/notes")
async def get_notes(session_id: str):
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Session not found.")
    document = await app.state.db.notes.find_one({"sessionId": session_id}, {"_id": 0})
    if not document:
        return {"sessionId": session_id, "notes": None}
    updated_at = document.get("updatedAt")
    return {
        "sessionId": session_id,
        "notes": document.get("notes"),
        "updatedAt": updated_at.isoformat() if updated_at else None,
    }


@app.post("/api/sessions/{session_id}/generate-notes")
async def create_notes(session_id: str):
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Session not found.")
    await _enforce_ai_rate_limit(session_id, "notes", 3)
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
    await _enforce_ai_rate_limit(session_id, "notes", 3)
    transcript = await _load_transcript(session_id)
    if not transcript.strip():
        raise HTTPException(status_code=400, detail="The session has no transcript yet.")

    async def events():
        started = time.perf_counter()
        _, stats = prepare_transcript(transcript)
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



@app.get("/api/sessions/{session_id}/fact-checks")
async def get_fact_checks(session_id: str):
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Session not found.")
    cursor = app.state.db.fact_checks.find(
        {"sessionId": session_id}, {"_id": 0}
    ).sort("checkedAt", -1).limit(50)
    checks = await cursor.to_list(length=50)
    for check in checks:
        if check.get("checkedAt"):
            check["checkedAt"] = check["checkedAt"].isoformat()
    return {"sessionId": session_id, "factChecks": checks}


@app.post("/api/sessions/{session_id}/fact-check")
async def create_fact_checks(session_id: str):
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Session not found.")
    if not settings.tavily_api_key or not settings.deepseek_api_key:
        raise HTTPException(status_code=503, detail="TAVILY_API_KEY and DEEPSEEK_API_KEY are required for grounded fact-checking.")
    transcript = await _load_transcript(session_id)
    if not transcript.strip():
        raise HTTPException(status_code=400, detail="The session has no transcript yet.")
    if len(transcript) > settings.max_fact_check_chars:
        raise HTTPException(status_code=413, detail=f"Fact-checking is limited to {settings.max_fact_check_chars:,} transcript characters. Split the lecture into smaller sessions.")

    # The transcript digest is a stable idempotency key shared by all API workers.
    fingerprint = hashlib.sha256(transcript.encode("utf-8")).hexdigest()
    job_id = f"{session_id}:{fingerprint}"
    existing = await app.state.db.fact_check_jobs.find_one({"_id": job_id})
    if existing:
        if existing.get("status") == "completed":
            return {"sessionId": session_id, "factChecks": existing.get("factChecks", []), "cached": True}
        updated_at = existing.get("updatedAt")
        if updated_at and (datetime.now(timezone.utc) - updated_at).total_seconds() > 900:
            await app.state.db.fact_check_jobs.delete_one({"_id": job_id, "status": "running"})
        else:
            raise HTTPException(status_code=409, detail="Fact-checking is already running for this transcript.")

    await _enforce_ai_rate_limit(session_id, "fact-check", 2)
    now = datetime.now(timezone.utc)
    try:
        await app.state.db.fact_check_jobs.insert_one({
            "_id": job_id, "sessionId": session_id, "fingerprint": fingerprint,
            "status": "running", "createdAt": now, "updatedAt": now,
        })
    except DuplicateKeyError:
        raise HTTPException(status_code=409, detail="Fact-checking is already running for this transcript.")

    try:
        checks = await fact_check_session(app.state.db, session_id, transcript)
        safe_checks = [{**item, "checkedAt": item["checkedAt"].isoformat()} for item in checks]
        await app.state.db.fact_check_jobs.update_one(
            {"_id": job_id},
            {"$set": {"status": "completed", "factChecks": safe_checks, "updatedAt": datetime.now(timezone.utc)}},
        )
        return {"sessionId": session_id, "factChecks": safe_checks, "cached": False}
    except Exception as exc:
        await app.state.db.fact_check_jobs.delete_one({"_id": job_id, "status": "running"})
        logger.exception("Fact-check failed for session %s", session_id)
        provider_status = getattr(getattr(exc, "response", None), "status_code", None)
        detail = "Fact-checking failed. Check backend logs for the provider error."
        if provider_status:
            detail += f" Provider returned HTTP {provider_status}."
        raise HTTPException(status_code=502, detail=detail) from exc


@app.websocket("/ws/audio/{session_id}")
async def transcribe_audio(websocket: WebSocket, session_id: str):
    await websocket.accept()
    if not settings.deepgram_api_key:
        await websocket.send_json({"type": "error", "message": "DEEPGRAM_API_KEY is not configured."})
        await websocket.close(code=1011)
        return
    if not await app.state.db.sessions.find_one({"_id": session_id}, {"_id": 1}):
        await websocket.send_json({"type": "error", "message": "Session not found."})
        await websocket.close(code=1008)
        return
    if session_id in active_audio_sessions:
        await websocket.send_json({"type": "error", "message": "This session already has an active audio stream."})
        await websocket.close(code=1013)
        return
    active_audio_sessions.add(session_id)

    deepgram_url = (
        "wss://api.deepgram.com/v1/listen?"
        "model=nova-3&encoding=linear16&sample_rate=16000&channels=1"
        "&interim_results=true&smart_format=true&punctuate=true&endpointing=300"
    )
    write_queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=500)
    stop_event = asyncio.Event()
    writer_task: asyncio.Task | None = None

    async def persist_batch():
        batch: list[dict] = []
        last_flush = time.monotonic()
        while not stop_event.is_set() or not write_queue.empty() or batch:
            wait_for = max(0.05, settings.transcript_write_flush_seconds - (time.monotonic() - last_flush))
            try:
                item = await asyncio.wait_for(write_queue.get(), timeout=wait_for)
                batch.append(item)
            except asyncio.TimeoutError:
                pass
            should_flush = batch and (
                len(batch) >= settings.transcript_write_batch_size
                or time.monotonic() - last_flush >= settings.transcript_write_flush_seconds
                or (stop_event.is_set() and write_queue.empty())
            )
            if should_flush:
                now = datetime.now(timezone.utc)
                operations = [
                    UpdateOne(
                        {"sessionId": session_id, "chunkId": item["chunkId"]},
                        {"$setOnInsert": {**item, "createdAt": now}},
                        upsert=True,
                    )
                    for item in batch
                ]
                await app.state.db.transcript_chunks.bulk_write(operations, ordered=False)
                await app.state.db.sessions.update_one(
                    {"_id": session_id}, {"$set": {"updatedAt": now}}
                )
                batch.clear()
                last_flush = time.monotonic()

    try:
        async with websockets.connect(
            deepgram_url,
            additional_headers={"Authorization": f"Token {settings.deepgram_api_key}"},
            open_timeout=15,
            close_timeout=5,
            ping_interval=20,
            ping_timeout=20,
            max_size=2**20,
        ) as provider:
            await websocket.send_json({"type": "status", "message": "Connected to live transcription."})
            writer_task = asyncio.create_task(persist_batch())

            graceful_stop = asyncio.Event()

            async def receive_audio():
                while True:
                    packet = await websocket.receive()
                    if packet.get("type") == "websocket.disconnect":
                        return
                    audio = packet.get("bytes")
                    if audio:
                        await provider.send(audio)
                        continue
                    text = packet.get("text")
                    if text == "PING":
                        await websocket.send_text("PONG")
                    elif text == "STOP":
                        await provider.send(json.dumps({"type": "Finalize"}))
                        await asyncio.sleep(0.5)
                        await provider.send(json.dumps({"type": "CloseStream"}))
                        graceful_stop.set()
                        return

            async def receive_transcripts():
                async for raw in provider:
                    try:
                        event = json.loads(raw)
                    except (TypeError, json.JSONDecodeError):
                        continue
                    if event.get("type") == "Metadata":
                        continue
                    channel = event.get("channel") or {}
                    alternatives = channel.get("alternatives") or []
                    transcript_text = (alternatives[0].get("transcript") or "").strip() if alternatives else ""
                    if not transcript_text:
                        continue
                    is_final = bool(event.get("is_final"))
                    payload = {
                        "type": "transcript",
                        "text": transcript_text,
                        "is_final": is_final,
                        "speech_final": bool(event.get("speech_final")),
                        "timestamp": int(datetime.now(timezone.utc).timestamp() * 1000),
                    }
                    if is_final:
                        chunk_id = str(uuid4())
                        await write_queue.put({
                            "sessionId": session_id,
                            "chunkId": chunk_id,
                            "text": transcript_text,
                            "timestamp": datetime.now(timezone.utc),
                            "source": "tab_audio",
                        })
                        payload["id"] = chunk_id
                    await websocket.send_json(payload)

            async def provider_keepalive():
                while True:
                    await asyncio.sleep(8)
                    await provider.send(json.dumps({"type": "KeepAlive"}))

            audio_task = asyncio.create_task(receive_audio())
            transcript_task = asyncio.create_task(receive_transcripts())
            keepalive_task = asyncio.create_task(provider_keepalive())

            async def monitor_writer():
                await asyncio.shield(writer_task)
                raise RuntimeError("Transcript write-behind worker stopped unexpectedly.")

            writer_monitor_task = asyncio.create_task(monitor_writer())
            active_tasks = {audio_task, transcript_task, keepalive_task, writer_monitor_task}
            done, pending = await asyncio.wait(active_tasks, return_when=asyncio.FIRST_COMPLETED)
            if graceful_stop.is_set() and transcript_task in pending:
                try:
                    await asyncio.wait_for(transcript_task, timeout=4.0)
                    pending.discard(transcript_task)
                except asyncio.TimeoutError:
                    pass
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
            for task in done:
                if not task.cancelled() and task.exception():
                    raise task.exception()
            if graceful_stop.is_set():
                await websocket.send_json({"type": "status", "message": "Audio capture finalized."})
    except WebSocketDisconnect:
        logger.info("Audio client disconnected for session %s", session_id)
    except asyncio.CancelledError:
        raise
    except Exception:
        logger.exception("Deepgram WebSocket failed for session %s", session_id)
        try:
            await websocket.send_json({"type": "error", "message": "Live transcription connection failed. Check backend logs."})
            await websocket.close(code=1011)
        except Exception:
            pass
    finally:
        active_audio_sessions.discard(session_id)
        stop_event.set()
        if writer_task:
            try:
                await asyncio.wait_for(writer_task, timeout=10)
            except asyncio.TimeoutError:
                writer_task.cancel()
                await asyncio.gather(writer_task, return_exceptions=True)
            except Exception:
                logger.exception("Could not flush transcript batch for session %s", session_id)
