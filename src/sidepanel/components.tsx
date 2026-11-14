import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines, BookOpen, Captions, CheckCircle2, ChevronDown, FileText,
  LoaderCircle, ShieldCheck, Square, AlertTriangle, ArrowDown
} from "lucide-react";
import type { StudyNotes, TranscriptEntry } from "../shared/types";

export type WorkspaceTab = "transcript" | "notes" | "fact-checks";
export type SourceKind = "youtube" | "tab-audio" | "unknown";
export type SessionOption = { id: string; title: string; sourceUrl: string; createdAt?: string };
export type FactCheck = {
  id: string;
  claim: string;
  verdict: "supported" | "contradicted" | "mixed" | "unverified" | string;
  explanation: string;
  confidence: "low" | "medium" | "high" | string;
  sources: Array<{ title: string; url: string; snippet: string }>;
};
export type Capabilities = { deepgram_enabled: boolean; tavily_enabled: boolean; deepseek_enabled: boolean; };

const tabItems: Array<{ id: WorkspaceTab; label: string; icon: typeof Captions }> = [
  { id: "transcript", label: "Transcript", icon: Captions },
  { id: "notes", label: "Notes", icon: FileText },
  { id: "fact-checks", label: "Fact-Checks", icon: ShieldCheck }
];

export function TopBar(props: {
  sessions: SessionOption[];
  sessionId: string;
  sourceTitle: string;
  sourceKind: SourceKind;
  recording: boolean;
  activeTab: WorkspaceTab;
  factCount: number;
  onSessionChange: (id: string) => void;
  onTabChange: (tab: WorkspaceTab) => void;
  onCapture: () => void;
  captureDisabled?: boolean;
}) {
  const { sessions, sessionId, sourceTitle, sourceKind, recording, activeTab, factCount } = props;
  const sourceLabel = sourceKind === "youtube" ? "YouTube captions" : sourceKind === "tab-audio" ? "Tab audio" : "No source";
  return <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 px-3 pb-2 pt-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
    <div className="flex min-w-0 items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"><BookOpen size={16}/></div>
        <div className="min-w-0">
          <div className="text-[9px] font-semibold uppercase tracking-[.14em] text-zinc-500">Notetaker</div>
          <div className="max-w-[190px] truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100" title={sourceTitle}>{sourceTitle}</div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-1 text-[10px] text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">
        <span className={recording ? "h-1.5 w-1.5 rounded-full bg-emerald-500" : "h-1.5 w-1.5 rounded-full bg-zinc-400"}/>
        {recording ? "Live" : "Idle"}
      </div>
    </div>
    <div className="mt-2 flex items-center gap-2">
      <label className="min-w-0 flex-1">
        <span className="sr-only">Session</span>
        <select value={sessionId} onChange={(event) => props.onSessionChange(event.target.value)} className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2 text-[11px] text-zinc-800 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
          <option value="">Current session</option>
          {sessions.map((session) => <option key={session.id} value={session.id}>{session.title}</option>)}
        </select>
      </label>
      <span className="shrink-0 rounded-md bg-zinc-100 px-2 py-2 text-[9px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{sourceLabel}</span>
      <button type="button" onClick={props.onCapture} disabled={props.captureDisabled} className={recording ? "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-2.5 text-[10px] font-semibold text-rose-700 disabled:opacity-40 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300" : "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-zinc-900 px-2.5 text-[10px] font-semibold text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"}>
        {recording ? <Square size={12}/> : <AudioLines size={13}/>}
        {recording ? "Stop capture" : "Start capture"}
      </button>
    </div>
    <nav aria-label="Workspace views" role="tablist" className="mt-2 grid grid-cols-3 gap-1 rounded-md bg-zinc-100 p-1 dark:bg-zinc-900">
      {tabItems.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" aria-selected={activeTab === id} tabIndex={activeTab === id ? 0 : -1} onKeyDown={(event) => { if (event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Home" || event.key === "End") { event.preventDefault(); const index = tabItems.findIndex((tab) => tab.id === id); const next = event.key === "Home" ? 0 : event.key === "End" ? tabItems.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabItems.length) % tabItems.length; props.onTabChange(tabItems[next].id); (event.currentTarget.parentElement?.children[next] as HTMLButtonElement | undefined)?.focus(); } }} onClick={() => props.onTabChange(id)} aria-current={activeTab === id ? "page" : undefined} className={activeTab === id ? "flex h-8 items-center justify-center gap-1.5 rounded bg-white text-[10px] font-semibold text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100" : "flex h-8 items-center justify-center gap-1.5 rounded text-[10px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"}>
        <Icon size={13}/>{label}{id === "fact-checks" && factCount > 0 && <span className="rounded bg-zinc-200 px-1 text-[9px] dark:bg-zinc-700">{factCount}</span>}
      </button>)}
    </nav>
  </header>;
}

export function AudioFlowIndicator({ recording, packetCount, interimText }: { recording: boolean; packetCount: number; interimText: string }) {
  if (!recording) return null;
  return <div className="flex items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-3 py-2 text-[10px] dark:border-zinc-800 dark:bg-zinc-900">
    <div className="flex min-w-0 items-center gap-2">
      <span className="relative flex h-2 w-2 shrink-0"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-40"/><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600"/></span>
      <span className="font-medium text-zinc-700 dark:text-zinc-200">Audio stream active</span>
      <span className="font-mono tabular-nums text-zinc-500">{packetCount.toLocaleString()} packets</span>
    </div>
    {interimText && <span className="max-w-[42%] truncate italic text-zinc-400" aria-live="polite">{interimText}</span>}
  </div>;
}

export function NotesSkeleton() {
  return <div aria-label="Generating notes" aria-busy="true" className="space-y-5 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
    <div className="h-2 w-24 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800"/>
    <div className="h-6 w-3/4 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800"/>
    {[0, 1, 2].map((section) => <section key={section} className="space-y-2">
      <div className="h-4 w-28 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800"/>
      <div className="h-3 w-full animate-pulse rounded bg-zinc-100 dark:bg-zinc-900"/>
      <div className="h-3 w-11/12 animate-pulse rounded bg-zinc-100 dark:bg-zinc-900"/>
      <div className="h-3 w-4/5 animate-pulse rounded bg-zinc-100 dark:bg-zinc-900"/>
    </section>)}
    <section className="space-y-2">{[0,1,2].map((n) => <div key={n} className="h-12 animate-pulse rounded-md border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900"/>)}</section>
  </div>;
}

export function NotesView({ notes, busy, generationText, onGenerate, canGenerate, deepseekAvailable }: {
  notes: StudyNotes | null; busy: boolean; generationText: string; onGenerate: () => void; canGenerate: boolean; deepseekAvailable: boolean;
}) {
  if (busy && !notes) return <div className="space-y-3 p-3"><NotesSkeleton/><p className="text-center font-mono text-[10px] text-zinc-500">Generating structured notes…</p>{generationText && <p className="text-center font-mono text-[9px] text-zinc-400">Receiving structured response · {generationText.length.toLocaleString()} characters</p>}</div>;
  if (!notes) return <div className="space-y-2 p-3">{!deepseekAvailable && <FeatureNotice title="Note generation unavailable" detail="Add DEEPSEEK_API_KEY to the backend environment to generate structured notes."/>}<EmptyState icon={<FileText size={20}/>} title="No notes yet" description="Capture lecture content, then generate structured notes." action={canGenerate && deepseekAvailable ? <button onClick={onGenerate} className="mt-3 rounded-md bg-zinc-900 px-3 py-2 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">Generate notes</button> : undefined}/></div>;
  return <article className="space-y-5 p-4">
    <div><div className="font-mono text-[9px] font-semibold uppercase tracking-widest text-zinc-500">Lecture notes</div><h2 className="mt-2 text-xl font-semibold leading-tight tracking-tight text-zinc-950 dark:text-zinc-50">{notes.title}</h2></div>
    <section><SectionTitle>Summary</SectionTitle><p className="text-[13px] leading-6 text-zinc-700 dark:text-zinc-300">{notes.summary}</p></section>
    <section><SectionTitle>Key points</SectionTitle><ul className="list-disc space-y-2 pl-4 text-[13px] leading-5 text-zinc-700 dark:text-zinc-300">{notes.key_points.map((point, i) => <li key={i}>{point}</li>)}</ul></section>
    <section><SectionTitle>Concepts</SectionTitle><div className="divide-y divide-zinc-200 dark:divide-zinc-800">{notes.concepts.map((item) => <div key={item.term} className="py-3"><h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{item.term}</h3><p className="mt-1 text-xs leading-5 text-zinc-600 dark:text-zinc-400">{item.explanation}</p></div>)}</div></section>
    <section><SectionTitle>Retrieval practice</SectionTitle><div className="space-y-2">{notes.questions.map((item, i) => <details key={i} className="group rounded-md border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950"><summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-3 text-xs font-medium text-zinc-800 marker:hidden dark:text-zinc-200"><span>{item.question}</span><ChevronDown size={14} className="shrink-0 text-zinc-400 transition-transform group-open:rotate-180"/></summary><div className="border-t border-zinc-200 px-3 py-3 dark:border-zinc-800"><p className="mb-1 font-mono text-[9px] uppercase tracking-wide text-zinc-500">Answer</p><p className="text-xs leading-5 text-zinc-700 dark:text-zinc-300">{item.answer}</p></div></details>)}</div></section>
  </article>;
}

export function TranscriptView({ entries, interimText, recording, packetCount, audioStatus, onSave, onGenerate, canGenerate, busy, deepgramAvailable }: {
  entries: TranscriptEntry[]; interimText: string; recording: boolean; packetCount: number; audioStatus: string; onSave: () => void; onGenerate: () => void; canGenerate: boolean; busy: boolean; deepgramAvailable: boolean;
}) {
  const [page, setPage] = useState(0);
  const [following, setFollowing] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const PAGE_SIZE = 100;
  const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = useMemo(() => entries.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE), [entries, currentPage]);
  useEffect(() => { if (following) setPage(Math.max(0, pageCount - 1)); }, [entries.length, pageCount, following]);
  useEffect(() => { if (following && scrollRef.current) scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "auto" }); }, [currentPage, entries.length, following]);
  const goLive = () => { setPage(Math.max(0, pageCount - 1)); setFollowing(true); scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); };
  return <section className="flex min-h-0 flex-1 flex-col">
    <AudioFlowIndicator recording={recording} packetCount={packetCount} interimText={interimText}/>
    {audioStatus && <p role="status" className="border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[10px] leading-4 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">{audioStatus}</p>}
    {!deepgramAvailable && <div className="mx-3 mt-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[10px] leading-4 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">Tab audio transcription is unavailable. Add <code className="font-mono">DEEPGRAM_API_KEY</code> to the backend environment. YouTube captions can still be captured.</div>}
    <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
      <div><h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Transcript</h2><p className="font-mono text-[9px] text-zinc-500">{entries.length.toLocaleString()} segments · page {currentPage + 1}/{pageCount}</p></div>
      <div className="flex gap-1.5"><button onClick={onSave} disabled={!entries.length || busy} className="rounded border border-zinc-200 px-2 py-1.5 text-[10px] font-medium text-zinc-700 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300">Save</button><button onClick={onGenerate} disabled={!canGenerate || busy || recording} className="rounded bg-zinc-900 px-2 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900">Notes</button></div>
    </div>
    <div ref={scrollRef} onScroll={(event) => { const el = event.currentTarget; const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48; if (!atBottom) setFollowing(false); }} className="relative min-h-0 flex-1 overflow-auto bg-white px-3 py-2 dark:bg-zinc-950">
      {!following && recording && <button onClick={goLive} className="sticky top-1 z-10 ml-auto flex items-center gap-1 rounded-full border border-zinc-300 bg-white px-2.5 py-1.5 text-[10px] font-semibold text-zinc-800 shadow-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"><ArrowDown size={12}/> Jump to live</button>}
      {visible.length === 0 ? <EmptyState icon={<Captions size={20}/>} title="Waiting for transcript" description="Enable YouTube captions or start tab audio capture."/> : visible.map((entry) => <p key={entry.id} className="grid grid-cols-[58px_1fr] gap-2 border-b border-zinc-100 py-2.5 text-xs leading-5 dark:border-zinc-900"><time className="pt-0.5 font-mono text-[9px] tabular-nums text-zinc-400">{new Date(entry.timestamp).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit"})}</time><span className="text-zinc-800 dark:text-zinc-200">{entry.text}</span></p>)}
      {interimText && <p className="grid grid-cols-[58px_1fr] gap-2 py-2.5 text-xs italic leading-5 text-zinc-400"><span className="font-mono text-[9px] not-italic">LIVE</span><span>{interimText}</span></p>}
    </div>
    <div className="flex items-center justify-between border-t border-zinc-200 px-3 py-2 dark:border-zinc-800">
      <button onClick={() => { setPage(Math.max(0, currentPage - 1)); setFollowing(false); }} disabled={currentPage === 0} className="text-[10px] font-medium text-zinc-600 disabled:opacity-30 dark:text-zinc-400">← Earlier</button>
      <span className="font-mono text-[9px] text-zinc-400">{Math.min(entries.length, (currentPage + 1) * PAGE_SIZE).toLocaleString()} / {entries.length.toLocaleString()}</span>
      <button onClick={() => { setPage(Math.min(pageCount - 1, currentPage + 1)); setFollowing(currentPage + 1 >= pageCount - 1); }} disabled={currentPage >= pageCount - 1} className="text-[10px] font-medium text-zinc-600 disabled:opacity-30 dark:text-zinc-400">Later →</button>
    </div>
  </section>;
}

const verdictStyles: Record<string, string> = {
  supported: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300",
  contradicted: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300",
  mixed: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300",
  unverified: "border-zinc-300 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
};

export function FactChecksView({ checks, busy, onCheck, canCheck, capabilities }: {
  checks: FactCheck[]; busy: boolean; onCheck: () => void; canCheck: boolean; capabilities: Capabilities;
}) {
  return <section className="space-y-3 p-3">
    <div className="flex items-center justify-between"><div><h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Fact-checks</h2><p className="mt-0.5 text-[10px] text-zinc-500">Evidence and uncertainty for lecture claims</p></div><button onClick={onCheck} disabled={!canCheck || busy} className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-2.5 py-2 text-[10px] font-semibold text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900">{busy ? <LoaderCircle size={12} className="animate-spin"/> : <ShieldCheck size={12}/>}Check claims</button></div>
    {!capabilities.tavily_enabled && <FeatureNotice title="Source verification unavailable" detail="Add TAVILY_API_KEY to the backend environment to enable web evidence and source citations."/>}
    {!capabilities.deepseek_enabled && <FeatureNotice title="AI analysis unavailable" detail="Add DEEPSEEK_API_KEY to the backend environment to enable note generation and claim assessment."/>}
    {!capabilities.deepgram_enabled && <FeatureNotice title="Live audio unavailable" detail="Add DEEPGRAM_API_KEY to the backend environment to enable tab-audio transcription. YouTube captions remain available."/>}
    {checks.length === 0 ? <EmptyState icon={<CheckCircle2 size={20}/>} title="No claims reviewed" description="Run a fact-check to inspect factual claims from this session."/> : checks.map((check) => {
      const verdict = check.sources?.length ? String(check.verdict || "unverified").toLowerCase() : "unverified";
      const verdictLabel = verdict.charAt(0).toUpperCase() + verdict.slice(1);
      const style = verdictStyles[verdict] || verdictStyles.unverified;
      return <details key={check.id} className="rounded-md border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <summary className="flex cursor-pointer list-none items-start gap-2.5 p-3 marker:hidden">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-zinc-500"/>
          <span className="min-w-0 flex-1"><strong className="block text-xs font-semibold leading-5 text-zinc-900 dark:text-zinc-100">{check.claim}</strong><span className="mt-1.5 flex flex-wrap items-center gap-1.5"><span className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${style}`}>{verdictLabel}</span><span className="font-mono text-[9px] text-zinc-500">{String(check.confidence || "low").toLowerCase()} confidence</span></span></span><ChevronDown size={14} className="mt-1 shrink-0 text-zinc-400"/>
        </summary>
        <div className="space-y-3 border-t border-zinc-200 px-3 py-3 dark:border-zinc-800"><p className="text-xs leading-5 text-zinc-700 dark:text-zinc-300">{check.explanation || "No explanation was returned."}</p><div><div className="mb-2 font-mono text-[9px] font-semibold uppercase tracking-wider text-zinc-500">Sources · {(check.sources || []).length}</div>{check.sources?.length ? check.sources.map((source, index) => <a key={index} href={source.url} target="_blank" rel="noreferrer" className="mb-2 block rounded border border-zinc-200 p-2 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"><span className="block text-[11px] font-semibold text-zinc-800 underline decoration-zinc-300 underline-offset-2 dark:text-zinc-200">{source.title || source.url}</span>{source.snippet && <span className="mt-1 block text-[10px] leading-4 text-zinc-500">{source.snippet}</span>}<span className="mt-1 block break-all font-mono text-[9px] text-zinc-400">{source.url}</span></a>) : <p className="text-[10px] text-zinc-500">No sources were returned. Treat this claim as unverified.</p>}</div></div>
      </details>;
    })}
  </section>;
}

function FeatureNotice({ title, detail }: { title: string; detail: string }) {
  return <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 dark:border-amber-900 dark:bg-amber-950/40"><p className="text-[10px] font-semibold text-amber-900 dark:text-amber-200">{title}</p><p className="mt-1 text-[10px] leading-4 text-amber-800 dark:text-amber-300">{detail}</p></div>;
}
function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 border-b border-zinc-200 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-800">{children}</h3>;
}
function EmptyState({ icon, title, description, action }: { icon: React.ReactNode; title: string; description: string; action?: React.ReactNode }) {
  return <div className="flex min-h-48 flex-col items-center justify-center px-6 py-8 text-center"><div className="text-zinc-400">{icon}</div><h3 className="mt-3 text-xs font-semibold text-zinc-800 dark:text-zinc-200">{title}</h3><p className="mt-1.5 max-w-56 text-[10px] leading-4 text-zinc-500">{description}</p>{action}</div>;
}
