import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, Captions } from "lucide-react";
import type { TranscriptEntry } from "../shared/types";
import { formatEntryTime } from "./capture";
import { EmptyState, PanelHeader } from "./ui";

const PAGE_SIZE = 100;

type TranscriptProps = {
  entries: TranscriptEntry[];
  interimText: string;
  recording: boolean;
  busy: boolean;
  canGenerate: boolean;
  generateReason: string | null;
  onSave: () => void;
  onGenerate: () => void;
};

export function Transcript({ entries, interimText, recording, busy, canGenerate, generateReason, onSave, onGenerate }: TranscriptProps) {
  const [page, setPage] = useState(0);
  const [following, setFollowing] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = useMemo(() => entries.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE), [entries, currentPage]);

  useEffect(() => { if (following) setPage(Math.max(0, pageCount - 1)); }, [entries.length, pageCount, following]);
  useEffect(() => {
    if (following && scrollRef.current) scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "auto" });
  }, [currentPage, entries.length, interimText, following]);

  const goLive = () => {
    setPage(Math.max(0, pageCount - 1));
    setFollowing(true);
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "auto" });
  };

  const empty = visible.length === 0 && !interimText;

  return <section className="flex h-full min-h-0 flex-col" aria-label="Transcript">
    <PanelHeader title="Transcript" meta={entries.length.toLocaleString() + (entries.length === 1 ? " segment" : " segments")}
      actions={<>
        <button type="button" className="btn btn-quiet" onClick={onSave} disabled={!entries.length || busy}>Save</button>
        <button type="button" className="btn btn-primary" onClick={onGenerate} disabled={!canGenerate || busy}>Create notes</button>
      </>}/>
    {generateReason && entries.length > 0 && <p className="border-b border-rule bg-wash px-4 py-1.5 text-meta text-ink-2">{generateReason}</p>}

    <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} role="log" aria-label="Transcript segments" aria-live="off" tabIndex={0}
        onScroll={(event) => {
          const el = event.currentTarget;
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          if (!atBottom && following) setFollowing(false);
          if (atBottom && !following) setFollowing(true);
        }}
        className="h-full overflow-y-auto px-4 pb-6">
        {empty
          ? <EmptyState icon={<Captions size={22}/>}
              title={recording ? "Listening…" : "No transcript yet"}
              description={recording
                ? "Finalised segments appear here as speech is recognised."
                : "Turn on captions (CC) on a YouTube video, or start tab-audio capture on a lecture tab."}/>
          : <ol className="m-0 list-none p-0">
              {visible.map((entry) => {
                const time = formatEntryTime(entry);
                return <li key={entry.id} className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-3 border-b border-rule py-3">
                  <time className="pt-0.5 font-mono text-meta tabular-nums text-ink-3" dateTime={time.iso}>{time.label}</time>
                  <p className="prose-note m-0 text-[14px] leading-[1.65] text-ink">{entry.text}</p>
                </li>;
              })}
              {interimText && <li className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-3 border-b border-dashed border-rule py-3" aria-hidden="true">
                <span className="pt-0.5 font-mono text-meta font-bold uppercase text-live">Live</span>
                <p className="prose-note m-0 text-[14px] italic leading-[1.65] text-ink-3">{interimText}</p>
              </li>}
            </ol>}
      </div>
      {!following && <button type="button" onClick={goLive} aria-label="Jump to the latest transcript segment"
        className="btn btn-primary absolute bottom-3 right-4 shadow-[0_3px_0_rgb(var(--rule))]"><ArrowDown size={13} aria-hidden="true"/>Latest</button>}
    </div>

    {pageCount > 1 && <nav aria-label="Transcript pages" className="flex shrink-0 items-center justify-between border-t border-rule bg-paper px-4 py-1.5">
      <button type="button" className="btn btn-quiet min-h-7 px-2" disabled={currentPage === 0}
        onClick={() => { setPage(Math.max(0, currentPage - 1)); setFollowing(false); }}>← Earlier</button>
      <span className="text-meta tabular-nums text-ink-3">Page {currentPage + 1} of {pageCount}</span>
      <button type="button" className="btn btn-quiet min-h-7 px-2" disabled={currentPage >= pageCount - 1}
        onClick={() => { setPage(Math.min(pageCount - 1, currentPage + 1)); setFollowing(currentPage + 1 >= pageCount - 1); }}>Later →</button>
    </nav>}
  </section>;
}
