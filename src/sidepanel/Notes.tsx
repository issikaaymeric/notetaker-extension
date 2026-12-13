import { useMemo, useState } from "react";
import { Check, Circle, FileText, LoaderCircle, RotateCcw } from "lucide-react";
import type { StudyNotes } from "../shared/types";
import type { Availability } from "./types";
import { EmptyState, Notice, PanelHeader } from "./ui";

type NotesProps = {
  notes: StudyNotes | null;
  generating: boolean;
  generationText: string;
  phase: string;
  canGenerate: boolean;
  generateReason: string | null;
  availability: Availability;
  onGenerate: () => void;
};

const STAGES = [
  { key: "title", label: "Title" },
  { key: "summary", label: "Summary" },
  { key: "key_points", label: "Key points" },
  { key: "concepts", label: "Concepts" },
  { key: "questions", label: "Practice questions" }
] as const;

const SECTIONS = [
  { id: "notes-summary", label: "Summary" },
  { id: "notes-points", label: "Key points" },
  { id: "notes-concepts", label: "Concepts" },
  { id: "notes-practice", label: "Practice" }
] as const;

export function Notes(props: NotesProps) {
  const { notes, generating, availability } = props;

  const actions = notes && !generating
    ? <button type="button" className="btn btn-secondary" onClick={props.onGenerate} disabled={!props.canGenerate}>Regenerate</button>
    : undefined;

  return <section className="flex h-full min-h-0 flex-col" aria-label="Study notes">
    <PanelHeader title="Notes" meta={generating ? "Generating…" : notes ? "Structured study document" : undefined} actions={actions}/>
    {notes && !generating && <nav aria-label="Jump to section" className="flex shrink-0 gap-1 overflow-x-auto border-b border-rule px-3 py-1">
      {SECTIONS.map((section) => <button key={section.id} type="button" className="btn btn-quiet min-h-7 px-2 text-meta"
        onClick={() => document.getElementById(section.id)?.scrollIntoView({ block: "start" })}>{section.label}</button>)}
    </nav>}
    <div className="min-h-0 flex-1 overflow-y-auto">
      {generating ? <GenerationProgress text={props.generationText} phase={props.phase}/>
        : notes ? <NotesDocument notes={notes}/>
        : <div className="space-y-4 px-4 pt-4">
            {availability === "off" && <Notice tone="warn" title="Note generation unavailable">Add DEEPSEEK_API_KEY to the backend environment to generate structured notes.</Notice>}
            {availability === "offline" && <Notice tone="warn" title="Backend unreachable">Notes can't be generated or loaded until the backend responds.</Notice>}
            <EmptyState icon={<FileText size={22}/>} title="Your notes will appear here"
              description="Capture a lecture, then turn the transcript into a summary, key points, concepts and recall questions."
              action={props.canGenerate
                ? <button type="button" className="btn btn-primary" onClick={props.onGenerate}>Generate notes</button>
                : props.generateReason ? <p className="text-meta text-ink-3">{props.generateReason}</p> : undefined}/>
          </div>}
    </div>
  </section>;
}

function GenerationProgress({ text, phase }: { text: string; phase: string }) {
  const reached = STAGES.map((stage) => text.includes('"' + stage.key + '"'));
  const highest = reached.lastIndexOf(true);
  return <div className="px-4 py-5" aria-busy="true">
    <div className="indeterminate-bar" aria-hidden="true"/>
    <p role="status" aria-live="polite" className="mt-3 font-serif text-[17px] font-semibold leading-snug text-ink">{phase || "Preparing lecture transcript"}</p>
    <p className="mt-0.5 text-meta tabular-nums text-ink-3">{text.length > 0 ? text.length.toLocaleString() + " characters received" : "Waiting for the first tokens…"}</p>
    <ol className="mt-5 space-y-2 border-t border-rule pt-4">
      {STAGES.map((stage, index) => {
        const done = highest > index;
        const active = highest === index || (highest === -1 && index === 0);
        return <li key={stage.key} className={"flex items-center gap-2.5 text-ui " + (done ? "text-ink" : active ? "font-semibold text-ink" : "text-ink-3")}>
          {done ? <Check size={14} aria-hidden="true"/> : active ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true"/> : <Circle size={12} aria-hidden="true"/>}
          <span>{stage.label}</span>
          <span className="sr-only">{done ? "done" : active ? "in progress" : "pending"}</span>
        </li>;
      })}
    </ol>
  </div>;
}

function NotesDocument({ notes }: { notes: StudyNotes }) {
  const practiceKey = useMemo(() => notes.questions.map((item) => item.question).join("|"), [notes.questions]);
  return <article className="prose-note mx-auto max-w-[44rem] px-4 pb-12 pt-5">
    <p className="kicker font-sans">Lecture notes</p>
    <h1 className="mt-1 text-[26px] font-semibold leading-[1.15] text-ink">{notes.title}</h1>

    <section id="notes-summary" className="mt-6 scroll-mt-2 border-t border-rule-strong pt-3">
      <h2 className="kicker font-sans">Summary</h2>
      <p className="mt-2 text-read text-ink">{notes.summary}</p>
    </section>

    <section id="notes-points" className="mt-8 scroll-mt-2 border-t border-rule-strong pt-3">
      <h2 className="kicker font-sans">Key points</h2>
      <ol className="mt-2 list-none space-y-2.5 p-0">
        {notes.key_points.map((point, index) => <li key={index} className="grid grid-cols-[1.75rem_minmax(0,1fr)] text-read text-ink">
          <span className="font-sans text-meta font-bold tabular-nums text-ink-3 pt-1">{String(index + 1).padStart(2, "0")}</span>
          <span>{point}</span>
        </li>)}
      </ol>
    </section>

    <section id="notes-concepts" className="mt-8 scroll-mt-2 border-t border-rule-strong pt-3">
      <h2 className="kicker font-sans">Concepts</h2>
      <dl className="mt-2 divide-y divide-rule">
        {notes.concepts.map((item, index) => <div key={item.term + index} className="py-3 first:pt-1">
          <dt className="text-[15px] font-semibold text-ink">{item.term}</dt>
          <dd className="m-0 mt-1 text-[14px] leading-[1.65] text-ink-2">{item.explanation}</dd>
        </div>)}
      </dl>
    </section>

    <section id="notes-practice" className="mt-8 scroll-mt-2 border-t border-rule-strong pt-3">
      <PracticeQuestions key={practiceKey} questions={notes.questions}/>
    </section>
  </article>;
}

type Mark = "knew" | "review";

function PracticeQuestions({ questions }: { questions: StudyNotes["questions"] }) {
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [marks, setMarks] = useState<Partial<Record<number, Mark>>>({});
  const knew = Object.values(marks).filter((mark) => mark === "knew").length;
  const review = Object.values(marks).filter((mark) => mark === "review").length;

  const toggle = (index: number) => setRevealed((current) => {
    const next = new Set(current);
    if (next.has(index)) next.delete(index); else next.add(index);
    return next;
  });
  const setMark = (index: number, mark: Mark) => setMarks((current) => ({ ...current, [index]: current[index] === mark ? undefined : mark }));
  const reset = () => { setRevealed(new Set()); setMarks({}); };

  if (questions.length === 0) return <p className="font-sans text-ui text-ink-3">No practice questions were generated.</p>;

  return <>
    <div className="flex items-baseline justify-between gap-2 font-sans">
      <h2 className="kicker">Retrieval practice</h2>
      <button type="button" className="btn btn-quiet min-h-7 px-2 text-meta" onClick={reset} disabled={revealed.size === 0 && knew + review === 0}>
        <RotateCcw size={12} aria-hidden="true"/>Reset
      </button>
    </div>
    <p className="mt-1 font-sans text-meta text-ink-3">Answer from memory first, then reveal. <span aria-live="polite" className="tabular-nums">{knew} recalled · {review} to review · {questions.length} total</span></p>
    <ol className="mt-3 list-none space-y-3 p-0">
      {questions.map((item, index) => {
        const open = revealed.has(index);
        const answerId = "answer-" + index;
        return <li key={index} className="border border-rule-strong">
          <div className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-0 p-3">
            <span className="font-sans text-meta font-bold tabular-nums text-ink-3">Q{index + 1}</span>
            <p className="m-0 text-[15px] font-semibold leading-snug text-ink">{item.question}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 border-t border-rule px-3 py-2 font-sans">
            <button type="button" className="btn btn-secondary min-h-7 px-2.5" aria-expanded={open} aria-controls={answerId} onClick={() => toggle(index)}>
              {open ? "Hide answer" : "Reveal answer"}
            </button>
            {open && <>
              <button type="button" className={"btn min-h-7 px-2.5 " + (marks[index] === "knew" ? "btn-primary" : "btn-quiet")} aria-pressed={marks[index] === "knew"} onClick={() => setMark(index, "knew")}>Got it</button>
              <button type="button" className={"btn min-h-7 px-2.5 " + (marks[index] === "review" ? "btn-primary" : "btn-quiet")} aria-pressed={marks[index] === "review"} onClick={() => setMark(index, "review")}>Review again</button>
            </>}
          </div>
          {open && <div id={answerId} className="border-t border-rule bg-wash p-3">
            <p className="kicker mb-1 font-sans">Suggested answer</p>
            <p className="m-0 text-[14px] leading-[1.65] text-ink">{item.answer}</p>
          </div>}
        </li>;
      })}
    </ol>
  </>;
}
