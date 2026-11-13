export type TranscriptEntry = {
  id: string;
  text: string;
  timestamp: number;
  videoTime?: number;
};

export type StudyNotes = {
  title: string;
  summary: string;
  key_points: string[];
  concepts: Array<{ term: string; explanation: string }>;
  questions: Array<{ question: string; answer: string }>;
};

export type Session = {
  id: string;
  title: string;
  sourceUrl: string;
  createdAt: string;
  transcript: TranscriptEntry[];
  notes?: StudyNotes;
};