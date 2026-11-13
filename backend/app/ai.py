import json
import httpx
from .config import settings
from .schemas import StudyNotes

SYSTEM_PROMPT = """You are an expert academic learning assistant.
Turn lecture transcripts into accurate, useful study notes.
Use only information supported by the transcript. Do not invent facts.
Return valid JSON with exactly these keys:
title (string), summary (string), key_points (array of strings),
concepts (array of {term, explanation}), questions (array of {question, answer}).
Create clear explanations and useful retrieval-practice questions.
If the transcript is incomplete or unclear, say so in the notes."""


async def generate_study_notes(transcript: str) -> StudyNotes:
    if not settings.deepseek_api_key:
        raise RuntimeError("DEEPSEEK_API_KEY is not configured.")

    payload = {
        "model": settings.deepseek_model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": f"Create study notes from this lecture transcript:\n\n{transcript}"},
        ],
        "response_format": {"type": "json_object"},
        "thinking": {"type": "disabled"},
        "temperature": 0.2,
        "max_tokens": 6000,
    }
    async with httpx.AsyncClient(timeout=90) as client:
        response = await client.post(
            f"{settings.deepseek_base_url.rstrip('/')}/chat/completions",
            headers={"Authorization": f"Bearer {settings.deepseek_api_key}"},
            json=payload,
        )
        response.raise_for_status()
        content = response.json()["choices"][0]["message"]["content"]

    return StudyNotes.model_validate(json.loads(content))