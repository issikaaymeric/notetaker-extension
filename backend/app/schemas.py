from pydantic import BaseModel, Field
from typing import Optional


class SessionCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    source_url: str = Field(default="", max_length=2000)


class TranscriptEntry(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=10000)
    timestamp: int
    videoTime: Optional[float] = None


class TranscriptBatch(BaseModel):
    entries: list[TranscriptEntry] = Field(min_length=1, max_length=200)


class Concept(BaseModel):
    term: str
    explanation: str


class PracticeQuestion(BaseModel):
    question: str
    answer: str


class StudyNotes(BaseModel):
    title: str
    summary: str
    key_points: list[str]
    concepts: list[Concept]
    questions: list[PracticeQuestion]