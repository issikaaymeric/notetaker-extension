import json
from datetime import datetime, timezone
from uuid import uuid4

import httpx

from .config import settings


async def _deepseek_json(client: httpx.AsyncClient, prompt: str) -> dict:
    response = await client.post(
        f"{settings.deepseek_base_url.rstrip('/')}/chat/completions",
        headers={"Authorization": f"Bearer {settings.deepseek_api_key}"},
        json={
            "model": settings.deepseek_model,
            "messages": [
                {"role": "system", "content": "You are a careful academic research assistant. Never invent evidence. Return only valid JSON."},
                {"role": "user", "content": prompt},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.1,
            "max_tokens": 1800,
        },
    )
    response.raise_for_status()
    payload = response.json()
    choices = payload.get("choices") or []
    if not choices:
        raise ValueError("DeepSeek returned no choices for a fact-check request.")

    choice = choices[0]
    message = choice.get("message") or {}
    content = message.get("content")

    if not isinstance(content, str) or not content.strip():
        finish_reason = choice.get("finish_reason", "unknown")
        raise ValueError(
            "DeepSeek returned an empty response while extracting or assessing claims "
            f"(finish_reason={finish_reason}). Check the configured model and token limits."
        )

    # Accept JSON returned directly, inside Markdown fences, or after brief prose.
    cleaned = content.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.split("\\n", 1)[-1]
        if cleaned.rstrip().endswith("```"):
            cleaned = cleaned.rstrip()[:-3].strip()

    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start < 0 or end <= start:
            raise ValueError(
                "DeepSeek returned non-JSON content for a fact-check request "
                f"(finish_reason={choice.get('finish_reason', 'unknown')})."
            )
        try:
            parsed = json.loads(cleaned[start:end + 1])
        except json.JSONDecodeError as exc:
            raise ValueError(
                "DeepSeek returned malformed JSON for a fact-check request "
                f"(finish_reason={choice.get('finish_reason', 'unknown')})."
            ) from exc

    if not isinstance(parsed, dict):
        raise ValueError("DeepSeek fact-check response must be a JSON object.")
    return parsed


async def fact_check_session(db, session_id: str, transcript: str) -> list[dict]:
    if not settings.deepseek_api_key:
        raise RuntimeError("DEEPSEEK_API_KEY is not configured.")
    if not settings.tavily_api_key:
        raise RuntimeError("TAVILY_API_KEY is not configured.")

    timeout = httpx.Timeout(45.0, connect=10.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        extracted = await _deepseek_json(
            client,
            "Extract up to five specific, externally verifiable factual or technical claims "
            "from this lecture transcript. Ignore opinions, instructions, examples without "
            "assertions, and claims that cannot be checked. Preserve the original wording. "
            'Return JSON: {"claims":[{"claim":"...","context":"..."}]}. '
            "Transcript:\\n" + transcript[-50000:],
        )
        claims = extracted.get("claims", [])[:5]
        results = []
        for item in claims:
            claim = str(item.get("claim", "")).strip()
            if not claim:
                continue
            search_response = await client.post(
                "https://api.tavily.com/search",
                json={
                    "api_key": settings.tavily_api_key,
                    "query": claim,
                    "search_depth": "basic",
                    "max_results": 4,
                    "include_answer": False,
                },
            )
            search_response.raise_for_status()
            sources = [
                {
                    "title": source.get("title", ""),
                    "url": source.get("url", ""),
                    "snippet": (source.get("content") or "")[:1200],
                }
                for source in search_response.json().get("results", [])
            ]
            assessment = await _deepseek_json(
                client,
                "Assess the lecture claim using ONLY the supplied search evidence. "
                "Do not assume search snippets are complete. Use verdict supported, "
                "contradicted, mixed, or unverified. If evidence is insufficient, choose "
                "unverified. Return JSON with verdict, explanation, confidence (low/medium/high).\n"
                + "CLAIM: " + claim + "\nEVIDENCE: " + json.dumps(sources, ensure_ascii=False),
            )
            results.append({
                "id": str(uuid4()),
                "sessionId": session_id,
                "claim": claim,
                "context": str(item.get("context", "")),
                "verdict": assessment.get("verdict", "unverified"),
                "explanation": assessment.get("explanation", "Insufficient evidence to assess this claim."),
                "confidence": assessment.get("confidence", "low"),
                "sources": sources,
                "checkedAt": datetime.now(timezone.utc),
            })

    if results:
        await db.fact_checks.insert_many(results)

    # PyMongo adds an ObjectId _id to each inserted dictionary. Do not expose
    # those database-only identifiers in the API response.
    return [{key: value for key, value in item.items() if key != "_id"} for item in results]
