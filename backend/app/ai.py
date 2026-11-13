import json
import re
from collections.abc import AsyncIterator

import httpx

from .config import settings
from .schemas import StudyNotes

SYSTEM_PROMPT = """You are an expert academic learning assistant.
Turn lecture transcripts into accurate, useful study notes.
Use only information supported by the transcript. Do not invent facts.
Return valid JSON with exactly these keys:
title (string), summary (string), key_points (array of strings),
concepts (array of {term, explanation}), questions (array of {question, answer}).
Create concise but useful explanations and retrieval-practice questions.
Prioritize the most important ideas. Avoid repeating the same point.
If the transcript is incomplete or unclear, say so in the notes."""


def prepare_transcript(transcript: str, chunk_chars: int = 9000) -> tuple[str, dict]:
    """Normalize captions, remove adjacent duplicates, and label coherent context chunks."""
    lines = [re.sub(r"\s+", " ", line).strip() for line in transcript.splitlines()]
    cleaned: list[str] = []
    previous = None
    for line in lines:
        if not line:
            continue
        normalized = line.casefold().strip(" .,!?:;")
        if normalized == previous:
            continue
        cleaned.append(line)
        previous = normalized

    normalized_text = "\n".join(cleaned)
    original_chars = len(transcript)
    truncated = len(normalized_text) > 80000
    if truncated:
        normalized_text = normalized_text[-80000:]
        # Avoid starting in the middle of a caption line.
        normalized_text = normalized_text.split("\n", 1)[-1]

    sections: list[str] = []
    current = ""
    for line in normalized_text.splitlines():
        if current and len(current) + len(line) + 1 > chunk_chars:
            sections.append(current)
            current = line
        else:
            current = f"{current}\n{line}".strip() if current else line
    if current:
        sections.append(current)

    formatted = "\n\n".join(
        f"[LECTURE SECTION {index + 1}]\n{section}"
        for index, section in enumerate(sections)
    )
    return formatted, {
        "original_characters": original_chars,
        "processed_characters": len(normalized_text),
        "sections": len(sections),
        "truncated": truncated,
    }


async def stream_study_notes(transcript: str) -> AsyncIterator[str]:
    if not settings.deepseek_api_key:
        raise RuntimeError("DEEPSEEK_API_KEY is not configured.")

    prepared, _ = prepare_transcript(transcript)
    payload = {
        "model": settings.deepseek_model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": (
                    "Create complete academic study notes from the lecture transcript below. "
                    "Consider all lecture sections together and return one coherent set of notes. "
                    "Keep the JSON concise but sufficiently detailed.\n\n"
                    f"{prepared}"
                ),
            },
        ],
        "response_format": {"type": "json_object"},
        "thinking": {"type": "disabled"},
        "temperature": 0.2,
        "max_tokens": 3500,
        "stream": True,
    }

    timeout = httpx.Timeout(120.0, connect=10.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        async with client.stream(
            "POST",
            f"{settings.deepseek_base_url.rstrip('/')}/chat/completions",
            headers={
                "Authorization": f"Bearer {settings.deepseek_api_key}",
                "Accept": "text/event-stream",
            },
            json=payload,
        ) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if not data or data == "[DONE]":
                    continue
                event = json.loads(data)
                choices = event.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                content = delta.get("content")
                if content:
                    yield content


async def generate_study_notes(transcript: str) -> StudyNotes:
    parts = [part async for part in stream_study_notes(transcript)]
    return StudyNotes.model_validate(json.loads("".join(parts)))
