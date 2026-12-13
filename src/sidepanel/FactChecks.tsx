import { useState } from "react";
import { CheckCircle2, ChevronDown, CircleHelp, ExternalLink, LoaderCircle, ShieldCheck, ShieldQuestion, SquareSlash, SquareMinus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { hostnameOf, safeHttpUrl } from "./capture";
import type { Availability, FactCheck, Verdict } from "./types";
import { EmptyState, Notice, PanelHeader } from "./ui";

type FactChecksProps = {
  checks: FactCheck[];
  busy: boolean;
  canCheck: boolean;
  checkReason: string | null;
  sourcesAvailability: Availability;
  analysisAvailability: Availability;
  onCheck: () => void;
};

const VERDICTS: Record<Verdict, { label: string; icon: LucideIcon; text: string; border: string; tint: string }> = {
  supported: { label: "Supported", icon: CheckCircle2, text: "text-verdict-supported", border: "border-l-verdict-supported", tint: "bg-verdict-supported/10" },
  contradicted: { label: "Contradicted", icon: SquareSlash, text: "text-verdict-contradicted", border: "border-l-verdict-contradicted", tint: "bg-verdict-contradicted/10" },
  mixed: { label: "Mixed", icon: SquareMinus, text: "text-verdict-mixed", border: "border-l-verdict-mixed", tint: "bg-verdict-mixed/10" },
  unverified: { label: "Unverified", icon: CircleHelp, text: "text-verdict-unverified", border: "border-l-verdict-unverified", tint: "bg-verdict-unverified/10" }
};

/** A claim without any returned source can never be presented as verified. */
function normalizeVerdict(check: FactCheck): { verdict: Verdict; downgraded: boolean } {
  const raw = String(check.verdict || "unverified").toLowerCase();
  const known = (raw in VERDICTS ? raw : "unverified") as Verdict;
  if (!check.sources?.length && known !== "unverified") return { verdict: "unverified", downgraded: true };
  return { verdict: known, downgraded: false };
}

function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const { label, icon: Icon, text, tint } = VERDICTS[verdict];
  return <span className={"inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-meta font-bold uppercase tracking-wide " + text + " " + tint}>
    <Icon size={13} aria-hidden="true"/>{label}
  </span>;
}

export function FactChecks(props: FactChecksProps) {
  const { checks, busy } = props;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const normalized = checks.map((check) => ({ check, ...normalizeVerdict(check) }));
  const tally = (Object.keys(VERDICTS) as Verdict[]).map((verdict) => ({ verdict, count: normalized.filter((item) => item.verdict === verdict).length }));
  const unavailable = props.sourcesAvailability === "off" || props.analysisAvailability === "off" || props.sourcesAvailability === "offline";

  return <section className="flex h-full min-h-0 flex-col" aria-label="Fact-checks">
    <PanelHeader title="Fact-checks" meta={checks.length > 0 ? checks.length + (checks.length === 1 ? " claim reviewed" : " claims reviewed") : "Up to 5 claims per run"}
      actions={<button type="button" className="btn btn-primary" onClick={props.onCheck} disabled={!props.canCheck || busy}>
        {busy ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true"/> : <ShieldCheck size={13} aria-hidden="true"/>}
        {busy ? "Checking" : checks.length ? "Re-check" : "Check claims"}
      </button>}/>
    <p className="shrink-0 border-b border-rule bg-wash px-4 py-1.5 text-meta text-ink-2">
      Research aid, not proof. Open the sources and judge for yourself.
    </p>

    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="space-y-3 px-4 pt-3">
        {props.sourcesAvailability === "offline" && <Notice tone="warn" title="Backend unreachable">Saved fact-checks can't be refreshed until it responds.</Notice>}
        {props.sourcesAvailability === "off" && <Notice tone="warn" title="Source verification unavailable">Add TAVILY_API_KEY to the backend environment to search for evidence.</Notice>}
        {props.analysisAvailability === "off" && <Notice tone="warn" title="AI analysis unavailable">Add DEEPSEEK_API_KEY to the backend environment to extract and assess claims.</Notice>}
        {!unavailable && props.checkReason && !busy && <p className="text-meta text-ink-3">{props.checkReason}</p>}
      </div>

      {busy && <div role="status" aria-live="polite" className="px-4 py-5">
        <div className="indeterminate-bar" aria-hidden="true"/>
        <p className="mt-3 font-serif text-[17px] font-semibold text-ink">Checking claims against web sources…</p>
        <p className="mt-0.5 text-meta text-ink-3">This can take up to a minute.</p>
      </div>}

      {!busy && checks.length === 0 && <EmptyState icon={<ShieldQuestion size={22}/>} title="No claims reviewed yet"
        description="Run a check to pull out verifiable claims from the transcript and compare them with external sources."/>}

      {!busy && checks.length > 0 && <>
        <ul aria-label="Verdict summary" className="mx-4 mt-3 flex list-none flex-wrap gap-x-4 gap-y-1 border-y border-rule p-0 py-2">
          {tally.map(({ verdict, count }) => {
            const { icon: Icon, label, text } = VERDICTS[verdict];
            return <li key={verdict} className={"flex items-center gap-1 text-meta tabular-nums " + (count ? text : "text-ink-3")}>
              <Icon size={12} aria-hidden="true"/><span className="font-bold">{count}</span><span className="font-medium">{label}</span>
            </li>;
          })}
        </ul>
        <ol className="m-0 list-none px-4 pb-8 pt-3">
          {normalized.map(({ check, verdict, downgraded }) => {
            const meta = VERDICTS[verdict];
            const expanded = open.has(check.id);
            const panelId = "check-" + check.id;
            const sources = check.sources ?? [];
            return <li key={check.id} className={"mb-3 border border-rule border-l-4 bg-paper " + meta.border}>
              <div className="p-3">
                <p className="m-0 font-serif text-[15px] font-semibold leading-snug text-ink">{check.claim}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <VerdictBadge verdict={verdict}/>
                  <span className="text-meta text-ink-2">{String(check.confidence || "low").charAt(0).toUpperCase() + String(check.confidence || "low").slice(1).toLowerCase()} confidence</span>
                  <span className="text-meta tabular-nums text-ink-3">{sources.length} {sources.length === 1 ? "source" : "sources"}</span>
                </div>
                <p className={"mt-2 text-ui text-ink-2 " + (expanded ? "" : "line-clamp-2")}>{check.explanation || "No explanation was returned."}</p>
                {downgraded && <p className="mt-1 text-meta text-ink-3">No sources came back, so this claim is shown as unverified.</p>}
              </div>
              <button type="button" className="flex w-full items-center justify-between border-t border-rule px-3 py-2 text-left text-meta font-semibold text-ink hover:bg-wash"
                aria-expanded={expanded} aria-controls={panelId} onClick={() => toggle(check.id)}>
                <span>{expanded ? "Hide sources" : sources.length ? "Show sources and full explanation" : "Show full explanation"}</span>
                <ChevronDown size={14} className={"transition-transform " + (expanded ? "rotate-180" : "")} aria-hidden="true"/>
              </button>
              {expanded && <div id={panelId} className="border-t border-rule bg-wash px-3 py-2">
                {sources.length === 0
                  ? <p className="py-1 text-meta text-ink-2">No sources were returned for this claim.</p>
                  : <ul className="m-0 list-none divide-y divide-rule p-0">
                      {sources.map((source, index) => {
                        const href = safeHttpUrl(source.url);
                        const domain = hostnameOf(source.url);
                        const body = <>
                          <span className="block font-mono text-meta text-ink-3">{domain}</span>
                          <span className="mt-0.5 block text-ui font-semibold text-ink group-hover:underline">{source.title || domain}</span>
                          {source.snippet && <span className="mt-0.5 line-clamp-3 block text-meta text-ink-2">{source.snippet}</span>}
                        </>;
                        return <li key={index} className="py-2">
                          {href
                            ? <a href={href} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-2">
                                <span className="min-w-0 flex-1">{body}</span>
                                <ExternalLink size={13} className="mt-1 shrink-0 text-ink-3" aria-hidden="true"/>
                                <span className="sr-only">(opens in a new tab)</span>
                              </a>
                            : <div>{body}</div>}
                        </li>;
                      })}
                    </ul>}
              </div>}
            </li>;
          })}
        </ol>
      </>}
    </div>
  </section>;
}
