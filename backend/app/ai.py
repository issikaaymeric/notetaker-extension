import json
import re
from collections.abc import AsyncIterator

import httpx
from pydantic import BaseModel, ConfigDict, Field

from .config import settings
from .schemas import Concept, StudyNotes


SYSTEM_PROMPT = """You are an academic synthesis engine. Produce precise, high-density study material.
Use only the supplied lecture material. Never add facts, examples, dates, or definitions that are not supported by it.
Remove greetings, repetition, filler, rhetorical transitions, and generic motivational language.
Prioritize:
1. Accurate definitions and relationships between concepts.
2. Important mechanisms, processes, formulas, constraints, and cause/effect relationships.
3. Distinctions that learners commonly confuse.
4. Concrete examples only when the lecturer supplied them.
5. Retrieval-practice questions that test understanding and application, not trivia.
Return one JSON object matching the requested schema exactly. Do not add keys or prose outside JSON.
When information is unclear, explicitly mark the uncertainty instead of guessing."""


class SectionDigest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    digest: str = Field(min_length=1, max_length=5000)
    key_points: list[str] = Field(max_length=12)
    concepts: list[Concept] = Field(max_length=12)
    open_questions: list[str] = Field(max_length=6)


def prepare_transcript(transcript: str, chunk_chars: int = 24_000) -> tuple[list[str], dict]:
    """Normalize duplicate rolling captions and split the complete transcript without truncation."""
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
    sections: list[str] = []
    current = ""
    for line in normalized_text.splitlines():
        # A single oversized caption is split at a word boundary.
        while len(line) > chunk_chars:
            if current:
                sections.append(current)
                current = ""
            split_at = line.rfind(" ", 0, chunk_chars)
            split_at = split_at if split_at > 0 else chunk_chars
            sections.append(line[:split_at])
            line = line[split_at:].strip()
        if current and len(current) + len(line) + 1 > chunk_chars:
            sections.append(current)
            current = line
        else:
            current = f"{current}\n{line}".strip() if current else line
    if current:
        sections.append(current)

    return sections, {
        "original_characters": len(transcript),
        "processed_characters": len(normalized_text),
        "sections": len(sections),
        "truncated": False,
    }


async def _json_completion(client: httpx.AsyncClient, prompt: str, max_tokens: int) -> dict:
    if not settings.deepseek_api_key:
        raise RuntimeError("DEEPSEEK_API_KEY is not configured.")
    response = await client.post(
        f"{settings.deepseek_base_url.rstrip('/')}/chat/completions",
        headers={"Authorization": f"Bearer {settings.deepseek_api_key}"},
        json={
            "model": settings.deepseek_model,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": prompt},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.1,
            "max_tokens": max_tokens,
        },
    )
    response.raise_for_status()
    choices = response.json().get("choices") or []
    if not choices:
        raise ValueError("DeepSeek returned no choices.")
    content = (choices[0].get("message") or {}).get("content")
    if not isinstance(content, str) or not content.strip():
        raise ValueError("DeepSeek returned an empty structured response.")
    parsed = json.loads(content)
    if not isinstance(parsed, dict):
        raise ValueError("DeepSeek structured response must be a JSON object.")
    return parsed


async def _map_section(client: httpx.AsyncClient, section: str, index: int, total: int) -> SectionDigest:
    prompt = (
        f"Analyze lecture section {index + 1} of {total}. Extract only its important learning content. "
        "Return JSON with exactly: digest (string), key_points (string array), "
        "concepts (array of objects with term and explanation), open_questions (string array). "
        "Do not invent missing context. Keep the digest compact and preserve technical terms.\n\n"
        f"LECTURE SECTION:\n{section}"
    )
    parsed = await _json_completion(client, prompt, 500)
    return SectionDigest.model_validate(parsed)


async def _reduce_digests(client: httpx.AsyncClient, digests: list[str]) -> list[str]:
    current = digests
    while len(current) > 6:
        reduced: list[str] = []
        for offset in range(0, len(current), 6):
            group = current[offset:offset + 6]
            parsed = await _json_completion(
                client,
                "Merge these lecture digests without losing distinct concepts, definitions, "
                "relationships, caveats, or unresolved points. Remove overlap. Return JSON "
                "with exactly one key: digest (string). Do not add outside knowledge.\n\n"
                + "\n\n".join(group),
                700,
            )
            digest = parsed.get("digest")
            if not isinstance(digest, str) or not digest.strip():
                raise ValueError("DeepSeek returned an invalid intermediate reduction.")
            reduced.append(digest)
        current = reduced
    return current


async def stream_study_notes(transcript: str) -> AsyncIterator[str]:
    if not settings.deepseek_api_key:
        raise RuntimeError("DEEPSEEK_API_KEY is not configured.")

    sections, _ = prepare_transcript(transcript)
    timeout = httpx.Timeout(settings.ai_request_timeout_seconds, connect=10.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        digests: list[SectionDigest] = []
        for index, section in enumerate(sections):
            digests.append(await _map_section(client, section, index, len(sections)))

        reduced = await _reduce_digests(
            client,
            [
                json.dumps(item.model_dump(), ensure_ascii=False)
                for item in digests
            ],
        )
        final_prompt = (
            "Create the final StudyNotes JSON object from the following complete lecture synthesis. "
            "The exact schema is: title (string), summary (string), key_points (string array), "
            "concepts (array of {term, explanation}), questions (array of {question, answer}). "
            "Keep the summary concise and information-dense. Include definitions and important "
            "relationships. Produce 5-10 meaningful retrieval questions with answers. "
            "Do not add facts not present in the synthesis. Return only the JSON object.\n\n"
            + "\n\n".join(reduced)
        )
        async with client.stream(
            "POST",
            f"{settings.deepseek_base_url.rstrip('/')}/chat/completions",
            headers={
                "Authorization": f"Bearer {settings.deepseek_api_key}",
                "Accept": "text/event-stream",
            },
            json={
                "model": settings.deepseek_model,
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": final_prompt},
                ],
                "response_format": {"type": "json_object"},
                "temperature": 0.1,
                "max_tokens": 3500,
                "stream": True,
            },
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
                content = ((choices[0].get("delta") or {}).get("content"))
                if content:
                    yield content


async def generate_study_notes(transcript: str) -> StudyNotes:
    parts = [part async for part in stream_study_notes(transcript)]
    return StudyNotes.model_validate_json("".join(parts))
