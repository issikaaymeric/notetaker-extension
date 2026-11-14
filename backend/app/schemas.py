from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class SessionCreate(StrictModel):
    title: str = Field(min_length=1, max_length=300)
    source_url: str = Field(default="", max_length=2000)


class TranscriptEntry(StrictModel):
    id: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=10_000)
    timestamp: int = Field(ge=0)
    videoTime: float | None = Field(default=None, ge=0)


class TranscriptBatch(StrictModel):
    entries: list[TranscriptEntry] = Field(min_length=1, max_length=200)

    @field_validator("entries")
    @classmethod
    def unique_entry_ids(cls, entries):
        ids = [entry.id for entry in entries]
        if len(ids) != len(set(ids)):
            raise ValueError("Transcript batch contains duplicate entry IDs.")
        return entries


class Concept(StrictModel):
    term: str = Field(min_length=1, max_length=300)
    explanation: str = Field(min_length=1, max_length=3000)


class PracticeQuestion(StrictModel):
    question: str = Field(min_length=1, max_length=1000)
    answer: str = Field(min_length=1, max_length=3000)


class StudyNotes(StrictModel):
    title: str = Field(min_length=1, max_length=300)
    summary: str = Field(min_length=1, max_length=8000)
    key_points: list[str] = Field(max_length=60)
    concepts: list[Concept] = Field(max_length=60)
    questions: list[PracticeQuestion] = Field(max_length=40)


ExportFormat = Literal["markdown", "json"]
