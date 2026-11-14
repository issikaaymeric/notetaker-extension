import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

os.environ.setdefault("MONGODB_URI", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DEEPSEEK_API_KEY", "test-key")

from pydantic import ValidationError

from app.schemas import StudyNotes, TranscriptBatch
from app.ai import prepare_transcript
from app.fact_check import ClaimAssessment


class SchemaValidationTests(unittest.TestCase):
    def test_transcript_batch_rejects_duplicate_ids(self):
        with self.assertRaises(ValidationError):
            TranscriptBatch.model_validate({
                "entries": [
                    {"id": "same", "text": "First segment", "timestamp": 1},
                    {"id": "same", "text": "Second segment", "timestamp": 2},
                ]
            })

    def test_transcript_batch_rejects_oversized_batch(self):
        entries = [
            {"id": str(index), "text": "segment", "timestamp": index}
            for index in range(201)
        ]
        with self.assertRaises(ValidationError):
            TranscriptBatch.model_validate({"entries": entries})

    def test_study_notes_reject_unknown_keys(self):
        with self.assertRaises(ValidationError):
            StudyNotes.model_validate({
                "title": "Title",
                "summary": "Summary",
                "key_points": [],
                "concepts": [],
                "questions": [],
                "greeting": "Hello",
            })

    def test_claim_assessment_restricts_verdict_values(self):
        with self.assertRaises(ValidationError):
            ClaimAssessment.model_validate({
                "verdict": "probably_true",
                "explanation": "Not a supported verdict.",
                "confidence": "high",
            })

    def test_transcript_chunking_keeps_complete_input(self):
        transcript = "\n".join(f"Lecture point {index}" for index in range(7000))
        sections, stats = prepare_transcript(transcript, chunk_chars=4000)
        self.assertGreater(len(sections), 1)
        self.assertFalse(stats["truncated"])
        self.assertEqual(stats["processed_characters"], len(transcript))
        self.assertIn("Lecture point 0", sections[0])
        self.assertIn("Lecture point 6999", sections[-1])

    def test_adjacent_duplicate_caption_lines_are_removed(self):
        sections, stats = prepare_transcript("Repeated caption\nRepeated caption\nNew idea")
        self.assertEqual(stats["sections"], 1)
        self.assertEqual(sections[0].count("Repeated caption"), 1)
        self.assertIn("New idea", sections[0])


if __name__ == "__main__":
    unittest.main()
