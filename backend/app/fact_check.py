import json
from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, HttpUrl

from .config import settings


class ClaimItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    claim: str = Field(min_length=8, max_length=600)
    context: str = Field(default="", max_length=1000)


class ClaimExtraction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    claims: list[ClaimItem] = Field(max_length=5)


class ClaimAssessment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    verdict: Literal["supported", "contradicted", "mixed", "unverified"]
    explanation: str = Field(min_length=1, max_length=1600)
    confidence: Literal["low", "medium", "high"]


class EvidenceSource(BaseModel):
    model_config = ConfigDict(extra="ignore")
    title: str = Field(default="", max_length=500)
    url: HttpUrl
    snippet: str = Field(default="", max_length=1200)


FACT_CHECK_SYSTEM = """You are an evidence-bound claim assessor.
You must assess the claim ONLY from the search snippets supplied in this request.
Do not use prior knowledge, training data, intuition, or facts remembered from elsewhere.
Do not infer that a claim is true because it is familiar or widely repeated.
A search result is evidence only for what its supplied snippet actually states.
If evidence is absent, irrelevant, ambiguous, low quality, or insufficient, verdict MUST be unverified.
Use supported only when supplied snippets directly support the material claim.
Use contradicted only when supplied snippets directly conflict with the material claim.
Use mixed when credible supplied snippets materially support and contradict different parts.
Confidence describes strength and relevance of supplied evidence, not your general certainty.
Never invent sources, quotations, dates, statistics, or citations.
Return one JSON object matching the requested schema exactly. No conversational filler."""


async def _deepseek_json(client: httpx.AsyncClient, prompt: str, system: str = FACT_CHECK_SYSTEM) -> dict:
    response = await client.post(
        f"{settings.deepseek_base_url.rstrip('/')}/chat/completions",
        headers={"Authorization": f"Bearer {settings.deepseek_api_key}"},
        json={
            "model": settings.deepseek_model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0,
            "max_tokens": 1800,
        },
    )
    response.raise_for_status()
    choices = response.json().get("choices") or []
    if not choices:
        raise ValueError("DeepSeek returned no choices for a fact-check request.")
    content = (choices[0].get("message") or {}).get("content")
    if not isinstance(content, str) or not content.strip():
        raise ValueError("DeepSeek returned an empty fact-check response.")
    parsed = json.loads(content)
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
        extraction = await _deepseek_json(
            client,
            "Extract at most five distinct, externally verifiable factual or technical claims. "
            "Exclude opinions, instructions, hypotheticals, and vague assertions. Preserve exact "
            "meaning and context. Return JSON with exactly {claims:[{claim:string,context:string}]}.\n\n"
            "LECTURE TRANSCRIPT:\n" + transcript[:settings.max_fact_check_chars],
            system="You extract verifiable claims from supplied lecture text. Do not assess truth or add facts. Return only the requested JSON object.",
        )
        extracted = ClaimExtraction.model_validate(extraction)
        results = []
        for item in extracted.claims[:settings.max_fact_check_claims]:
            search_response = await client.post(
                "https://api.tavily.com/search",
                json={
                    "api_key": settings.tavily_api_key,
                    "query": item.claim[:500],
                    "search_depth": "basic",
                    "max_results": 4,
                    "include_answer": False,
                },
            )
            search_response.raise_for_status()
            raw_sources = search_response.json().get("results", [])
            sources: list[dict] = []
            for source in raw_sources:
                try:
                    validated = EvidenceSource(
                        title=source.get("title") or "",
                        url=source.get("url") or "",
                        snippet=(source.get("content") or "")[:1200],
                    )
                    sources.append(validated.model_dump(mode="json"))
                except Exception:
                    # Discard malformed or non-HTTP source URLs; never show fabricated links.
                    continue

            if not sources:
                assessment = ClaimAssessment(
                    verdict="unverified",
                    explanation="No usable search evidence was returned. The claim cannot be verified from the available sources.",
                    confidence="low",
                )
            else:
                assessed = await _deepseek_json(
                    client,
                    "Assess the claim strictly from the supplied Tavily snippets. "
                    "Do not use external knowledge or training data. Treat each snippet as incomplete. "
                    "If the snippets do not directly establish the claim, return unverified. "
                    "Return exactly {verdict,explanation,confidence}.\n\n"
                    f"CLAIM:\n{item.claim}\n\nCONTEXT:\n{item.context}\n\n"
                    "TAVILY SEARCH EVIDENCE (the only admissible evidence):\n"
                    + json.dumps(sources, ensure_ascii=False),
                )
                assessment = ClaimAssessment.model_validate(assessed)

            results.append({
                "id": str(uuid4()),
                "sessionId": session_id,
                "claim": item.claim,
                "context": item.context,
                "verdict": assessment.verdict,
                "explanation": assessment.explanation,
                "confidence": assessment.confidence,
                "sources": sources,
                "checkedAt": datetime.now(timezone.utc),
            })

    if results:
        await db.fact_checks.insert_many(results)
    return [{key: value for key, value in item.items() if key != "_id"} for item in results]
