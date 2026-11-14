import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, BookOpen, Captions, CheckCircle2, ChevronDown, FileText, Globe2, LoaderCircle, ShieldCheck, Square, AlertTriangle, ArrowDown } from "lucide-react";
import type { StudyNotes, TranscriptEntry } from "../shared/types";

export type WorkspaceTab = "transcript" | "notes" | "fact-checks";
export type SourceKind = "youtube" | "tab-audio" | "unknown";
export type SessionOption = { id: string; title: string; sourceUrl: string; createdAt?: string };
export type FactCheck = { id: string; claim: string; verdict: "supported" | "contradicted" | "mixed" | "unverified" | string; explanation: string; confidence: "low" | "medium" | "high" | string; sources: Array<{ title: string; url: string; snippet: string }> };
export type Capabilities = { deepgram_enabled: boolean; tavily_enabled: boolean; deepseek_enabled: boolean };

const tabs: Array<{ id: WorkspaceTab; label: string; icon: typeof Captions }> = [
  { id: "transcript", label: "Transcript", icon: Captions }, { id: "notes", label: "Notes", icon: FileText }, { id: "fact-checks", label: "Fact-Checks", icon: ShieldCheck }
];

export function SegmentedControl({ activeTab, factCount, onChange }: { activeTab: WorkspaceTab; factCount: number; onChange: (tab: WorkspaceTab) => void }) {
  const activeIndex = tabs.findIndex((tab) => tab.id === activeTab);
  return <div className="segmented-control" role="tablist" aria-label="Workspace views">
    <span className="segmented-indicator" aria-hidden="true" style={{ transform: "translateX(" + activeIndex * 100 + "%)" }}/>
    {tabs.map(({ id, label, icon: Icon }, index) => <button key={id} type="button" role="tab" id={"tab-" + id} aria-controls={"panel-" + id} aria-selected={activeTab === id} tabIndex={activeTab === id ? 0 : -1}
      onKeyDown={(event) => { if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return; event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length; onChange(tabs[next].id); (event.currentTarget.parentElement?.children[next + 1] as HTMLButtonElement | undefined)?.focus(); }}
      onClick={() => onChange(id)} className={"segmented-option " + (activeTab === id ? "is-active" : "")}>
      <Icon size={13} strokeWidth={1.8}/><span>{label}</span>{id === "fact-checks" && factCount > 0 && <span className="segmented-count">{factCount}</span>}
    </button>)}
  </div>;
}

export function CaptureHeader(props: { sessions: SessionOption[]; sessionId: string; sourceTitle: string; sourceKind: SourceKind; recording: boolean; activeTab: WorkspaceTab; factCount: number; onSessionChange: (id: string) => void; onTabChange: (tab: WorkspaceTab) => void; onCapture: () => void; captureDisabled?: boolean }) {
  const { sessions, sessionId, sourceTitle, sourceKind, recording, activeTab, factCount } = props;
  const sourceLabel = sourceKind === "youtube" ? "YouTube" : sourceKind === "tab-audio" ? "Tab audio" : "No source";
  return <header className="capture-header">
    <div className="flex min-w-0 items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2.5"><div className="brand-mark"><BookOpen size={16}/></div><div className="min-w-0"><div className="eyebrow">NOTETAKER</div><div className="max-w-[205px] truncate text-[13px] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50" title={sourceTitle}>{sourceTitle}</div></div></div>
      <span className={"capture-state " + (recording ? "capture-state-live" : "")} aria-live="polite"><span className="capture-dot"/>{recording ? "Recording" : "Ready"}</span>
    </div>
    <div className="mt-3 flex items-center gap-2">
      <label className="min-w-0 flex-1"><span className="sr-only">Choose a session</span><select value={sessionId} onChange={(event) => props.onSessionChange(event.target.value)} className="session-select"><option value="">Current session</option>{sessions.map((session) => <option key={session.id} value={session.id}>{session.title}</option>)}</select></label>
      <span className="source-chip"><span className="h-1.5 w-1.5 rounded-full bg-zinc-400"/>{sourceLabel}</span>
      <button type="button" onClick={props.onCapture} disabled={props.captureDisabled} aria-label={recording ? "Stop audio capture" : "Start audio capture"} className={"capture-button " + (recording ? "capture-button-stop" : "capture-button-start")}>{recording ? <Square size={12} fill="currentColor"/> : <AudioLines size={14}/>}{recording ? "Stop" : "Start"}</button>
    </div>
    <div className="mt-3"><SegmentedControl activeTab={activeTab} factCount={factCount} onChange={props.onTabChange}/></div>
  </header>;
}

export function AudioFlowIndicator({ recording, packetCount, interimText }: { recording: boolean; packetCount: number; interimText: string }) {
  if (!recording) return null;
  return <div className="audio-material" role="status"><div className="flex min-w-0 items-center gap-2"><span className="capture-dot capture-dot-active"/><span className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300">Audio stream active</span><span className="text-[10px] tabular-nums text-zinc-500">{packetCount.toLocaleString()} packets</span></div>{interimText && <span className="max-w-[42%] truncate text-[10px] italic text-zinc-500" aria-live="polite">{interimText}</span>}</div>;
}

export function NotesSkeleton() {
  return <div aria-label="Generating notes" aria-busy="true" className="space-y-6 px-4 py-5">
    <div className="space-y-3"><div className="skeleton-line h-2 w-24"/><div className="skeleton-line h-7 w-4/5"/><div className="skeleton-line h-3 w-full"/><div className="skeleton-line h-3 w-11/12"/><div className="skeleton-line h-3 w-3/4"/></div>
    {[0, 1, 2].map((section) => <section key={section} className="space-y-3"><div className="skeleton-line h-4 w-28"/><div className="skeleton-line h-3 w-full"/><div className="skeleton-line h-3 w-10/12"/><div className="skeleton-line h-3 w-4/5"/></section>)}
  </div>;
}

export function NotesDocument({ notes, busy, generationText, onGenerate, canGenerate, deepseekAvailable }: { notes: StudyNotes | null; busy: boolean; generationText: string; onGenerate: () => void; canGenerate: boolean; deepseekAvailable: boolean }) {
  if (busy && !notes) return <div id="panel-notes" role="tabpanel" aria-labelledby="tab-notes" className="h-full overflow-auto"><NotesSkeleton/><p className="pb-5 text-center text-[11px] text-zinc-500">Organizing your lecture into study notes…</p>{generationText && <p className="pb-4 text-center font-mono text-[10px] text-zinc-400">{generationText.length.toLocaleString()} characters received</p>}</div>;
  if (!notes) return <div id="panel-notes" role="tabpanel" aria-labelledby="tab-notes" className="p-4">{!deepseekAvailable && <FeatureNotice title="Note generation unavailable" detail="Add DEEPSEEK_API_KEY to the backend environment to generate structured notes."/>}<EmptyState icon={<FileText size={21}/>} title="Your notes will appear here" description="Capture a lecture first. Notetaker will organize its key ideas, concepts, and practice questions." action={canGenerate && deepseekAvailable ? <button onClick={onGenerate} className="primary-button mt-4">Generate notes</button> : undefined}/></div>;
  return <article id="panel-notes" role="tabpanel" aria-labelledby="tab-notes" className="notes-document">
    <header className="space-y-2 pb-5"><div className="eyebrow">LECTURE NOTES</div><h1 className="text-[23px] font-semibold leading-[1.15] tracking-tight text-zinc-950 dark:text-zinc-50">{notes.title}</h1><p className="text-[11px] text-zinc-500">Structured study document</p></header>
    <section className="editorial-section"><h2 className="editorial-heading">Summary</h2><p className="editorial-copy">{notes.summary}</p></section>
    <section className="editorial-section"><h2 className="editorial-heading">Key points</h2><ul className="editorial-list">{notes.key_points.map((point, index) => <li key={index}>{point}</li>)}</ul></section>
    <section className="editorial-section"><h2 className="editorial-heading">Concepts</h2><div className="divide-y divide-zinc-200/80 dark:divide-white/[0.08]">{notes.concepts.map((item) => <div key={item.term} className="py-3 first:pt-0 last:pb-0"><h3 className="text-[13px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">{item.term}</h3><p className="mt-1 text-[12px] leading-6 text-zinc-600 dark:text-zinc-400">{item.explanation}</p></div>)}</div></section>
    <section className="editorial-section"><h2 className="editorial-heading">Test your understanding</h2><div className="space-y-2">{notes.questions.map((item, index) => <details key={index} className="disclosure-card group"><summary className="flex cursor-pointer list-none items-center gap-3 px-3.5 py-3.5 marker:hidden"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-zinc-100 text-[10px] font-semibold tabular-nums text-zinc-500 dark:bg-zinc-800 dark:text-zinc-300">{index + 1}</span><span className="min-w-0 flex-1 text-[12px] font-medium leading-5 text-zinc-800 dark:text-zinc-200">{item.question}</span><ChevronDown size={15} className="shrink-0 text-zinc-400 transition-transform duration-200 group-open:rotate-180"/></summary><div className="disclosure-answer"><div className="mb-1.5 text-[9px] font-semibold uppercase tracking-[.12em] text-zinc-400">Suggested answer</div><p className="text-[12px] leading-6 text-zinc-700 dark:text-zinc-300">{item.answer}</p></div></details>)}</div></section>
  </article>;
}

export function TranscriptFeed({ entries, interimText, recording, packetCount, audioStatus, onSave, onGenerate, canGenerate, busy, deepgramAvailable }: { entries: TranscriptEntry[]; interimText: string; recording: boolean; packetCount: number; audioStatus: string; onSave: () => void; onGenerate: () => void; canGenerate: boolean; busy: boolean; deepgramAvailable: boolean }) {
  const [page, setPage] = useState(0); const [following, setFollowing] = useState(true); const scrollRef = useRef<HTMLDivElement>(null);
  const PAGE_SIZE = 100; const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE)); const currentPage = Math.min(page, pageCount - 1);
  const visible = useMemo(() => entries.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE), [entries, currentPage]);
  useEffect(() => { if (following) setPage(Math.max(0, pageCount - 1)); }, [entries.length, pageCount, following]);
  useEffect(() => { if (following && scrollRef.current) scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "auto" }); }, [currentPage, entries.length, following]);
  const goLive = () => { setPage(Math.max(0, pageCount - 1)); setFollowing(true); scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); };
  return <section id="panel-transcript" role="tabpanel" aria-labelledby="tab-transcript" className="flex min-h-0 flex-1 flex-col">
    <AudioFlowIndicator recording={recording} packetCount={packetCount} interimText={interimText}/>
    {audioStatus && <p role="status" className="border-b border-zinc-200/80 bg-zinc-50/80 px-4 py-2 text-[10px] leading-4 text-zinc-600 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-400">{audioStatus}</p>}
    {!deepgramAvailable && <div className="mx-4 mt-3 rounded-xl border border-amber-200/80 bg-amber-50/80 p-3 text-[11px] leading-5 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">Tab-audio transcription is unavailable. Add <code className="font-mono">DEEPGRAM_API_KEY</code> to the backend environment. YouTube captions can still be captured.</div>}
    <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-4"><div><h2 className="text-[13px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Transcript</h2><p className="mt-0.5 text-[10px] text-zinc-500">{entries.length.toLocaleString()} segments</p></div><div className="flex items-center gap-1.5"><button onClick={onSave} disabled={!entries.length || busy} className="secondary-button">Save</button><button onClick={onGenerate} disabled={!canGenerate || busy || recording} className="primary-button">Create notes</button></div></div>
    <div ref={scrollRef} onScroll={(event) => { const el = event.currentTarget; const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48; if (!atBottom && following) setFollowing(false); if (atBottom && !following) setFollowing(true); }} className="transcript-surface relative min-h-0 flex-1 overflow-auto px-4 pb-5 pt-1">
      {!following && <button onClick={goLive} className="jump-live" aria-label="Jump to the latest transcript segment"><ArrowDown size={13}/>Jump to live</button>}
      {visible.length === 0 ? <EmptyState icon={<Captions size={22}/>} title="Waiting for transcript" description="Enable YouTube captions or start tab-audio capture to see the lecture appear here."/> : visible.map((entry) => <div key={entry.id} className="transcript-row"><time className="transcript-time" dateTime={new Date(entry.timestamp).toISOString()}>{new Date(entry.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time><p className="transcript-copy">{entry.text}</p></div>)}
      {interimText && <div className="transcript-row transcript-interim"><span className="transcript-time">LIVE</span><p className="transcript-copy">{interimText}</p></div>}
    </div>
    <div className="flex items-center justify-between border-t border-zinc-200/80 px-4 py-2.5 text-[10px] dark:border-white/[0.08]"><button onClick={() => { setPage(Math.max(0, currentPage - 1)); setFollowing(false); }} disabled={currentPage === 0} className="quiet-button">← Earlier</button><span className="tabular-nums text-zinc-400">{Math.min(entries.length, (currentPage + 1) * PAGE_SIZE).toLocaleString()} / {entries.length.toLocaleString()}</span><button onClick={() => { setPage(Math.min(pageCount - 1, currentPage + 1)); setFollowing(currentPage + 1 >= pageCount - 1); }} disabled={currentPage >= pageCount - 1} className="quiet-button">Later →</button></div>
  </section>;
}

const verdictStyles: Record<string, string> = { supported: "verdict-supported", contradicted: "verdict-contradicted", mixed: "verdict-mixed", unverified: "verdict-unverified" };
export function FactCheckList({ checks, busy, onCheck, canCheck, capabilities }: { checks: FactCheck[]; busy: boolean; onCheck: () => void; canCheck: boolean; capabilities: Capabilities }) {
  return <section id="panel-fact-checks" role="tabpanel" aria-labelledby="tab-fact-checks" className="space-y-4 p-4">
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-[15px] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">Fact-checks</h2><p className="mt-1 text-[11px] leading-5 text-zinc-500">Evidence and uncertainty in this lecture</p></div><button onClick={onCheck} disabled={!canCheck || busy} className="primary-button shrink-0">{busy ? <LoaderCircle size={13} className="animate-spin"/> : <ShieldCheck size={13}/>}{busy ? "Checking" : "Check claims"}</button></div>
    {!capabilities.tavily_enabled && <FeatureNotice title="Source verification unavailable" detail="Add TAVILY_API_KEY to the backend environment to enable web evidence and source citations."/>}
    {!capabilities.deepseek_enabled && <FeatureNotice title="AI analysis unavailable" detail="Add DEEPSEEK_API_KEY to the backend environment to enable note generation and claim assessment."/>}
    {!capabilities.deepgram_enabled && <FeatureNotice title="Live audio unavailable" detail="Add DEEPGRAM_API_KEY to the backend environment to enable tab-audio transcription. YouTube captions remain available."/>}
    {checks.length === 0 ? <EmptyState icon={<CheckCircle2 size={22}/>} title="No claims reviewed" description="Run a fact-check to inspect factual claims and the evidence behind them."/> : <div className="inset-group">{checks.map((check) => {
      const verdict = check.sources?.length ? String(check.verdict || "unverified").toLowerCase() : "unverified"; const verdictLabel = verdict.charAt(0).toUpperCase() + verdict.slice(1);
      return <details key={check.id} className="fact-row group"><summary className="flex cursor-pointer list-none items-start gap-3 px-3.5 py-3.5 marker:hidden"><span className="mt-0.5 text-zinc-400"><AlertTriangle size={15}/></span><span className="min-w-0 flex-1"><strong className="block text-[12px] font-semibold leading-5 text-zinc-900 dark:text-zinc-100">{check.claim}</strong><span className="mt-2 flex flex-wrap items-center gap-2"><span className={"verdict-pill " + (verdictStyles[verdict] || verdictStyles.unverified)}>{verdictLabel}</span><span className="text-[10px] text-zinc-400">{String(check.confidence || "low").toLowerCase()} confidence</span><span className="text-[10px] text-zinc-400">{(check.sources || []).length} sources</span></span></span><ChevronDown size={14} className="mt-1 shrink-0 text-zinc-400 transition-transform duration-200 group-open:rotate-180"/></summary>
        <div className="space-y-3 border-t border-zinc-200/80 px-3.5 py-3.5 dark:border-white/[0.08]"><p className="text-[12px] leading-6 text-zinc-700 dark:text-zinc-300">{check.explanation || "No explanation was returned."}</p><div><h3 className="mb-2 text-[9px] font-semibold uppercase tracking-[.13em] text-zinc-400">Evidence sources</h3>{check.sources?.length ? <div className="space-y-1">{check.sources.map((source, index) => { let domain = source.url; try { domain = new URL(source.url).hostname.replace(/^www\./, ""); } catch { /* Keep the supplied URL visible. */ } return <a key={index} href={source.url} target="_blank" rel="noreferrer" className="source-link"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-300"><Globe2 size={14}/></span><span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">{source.title || domain}</span><span className="mt-0.5 block text-[9px] text-zinc-400">{domain}</span>{source.snippet && <span className="mt-1 block text-[10px] leading-4 text-zinc-500">{source.snippet}</span>}</span><span className="shrink-0 text-zinc-400" aria-hidden="true">↗</span></a>; })}</div> : <p className="text-[11px] text-zinc-500">No sources were returned. Treat this claim as unverified.</p>}</div></div>
      </details>;
    })}</div>}
  </section>;
}

function FeatureNotice({ title, detail }: { title: string; detail: string }) {
  return <div className="rounded-xl border border-amber-200/80 bg-amber-50/80 p-3 dark:border-amber-900/50 dark:bg-amber-950/25"><p className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">{title}</p><p className="mt-1 text-[10px] leading-5 text-amber-800 dark:text-amber-300">{detail}</p></div>;
}
function EmptyState({ icon, title, description, action }: { icon: React.ReactNode; title: string; description: string; action?: React.ReactNode }) {
  return <div className="flex min-h-52 flex-col items-center justify-center px-6 py-9 text-center"><div className="text-zinc-400">{icon}</div><h3 className="mt-3 text-[13px] font-semibold tracking-tight text-zinc-800 dark:text-zinc-200">{title}</h3><p className="mt-1.5 max-w-60 text-[11px] leading-5 text-zinc-500">{description}</p>{action}</div>;
}
