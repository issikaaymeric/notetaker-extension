import { useRef } from "react";
import type { KeyboardEvent } from "react";
import type { WorkspaceTab } from "./types";

const TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "transcript", label: "Transcript" },
  { id: "notes", label: "Notes" },
  { id: "fact-checks", label: "Fact-checks" }
];

export function Tabs({ active, counts, onChange }: { active: WorkspaceTab; counts: Partial<Record<WorkspaceTab, string>>; onChange: (tab: WorkspaceTab) => void }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1
      : (index + (event.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    onChange(TABS[next].id);
    refs.current[next]?.focus();
  };
  return <div role="tablist" aria-label="Workspace views" className="grid shrink-0 grid-cols-3 border-b border-rule-strong bg-paper">
    {TABS.map((tab, index) => {
      const selected = active === tab.id;
      return <button key={tab.id} ref={(node) => { refs.current[index] = node; }} type="button" role="tab" id={"tab-" + tab.id}
        aria-selected={selected} aria-controls={"panel-" + tab.id} tabIndex={selected ? 0 : -1}
        onClick={() => onChange(tab.id)} onKeyDown={(event) => onKeyDown(event, index)}
        className={"-mb-px flex min-w-0 items-center justify-center gap-1.5 border-b-2 px-1 py-2.5 text-ui transition-colors " +
          (selected ? "border-ink font-bold text-ink" : "border-transparent font-medium text-ink-3 hover:text-ink")}>
        <span className="truncate">{tab.label}</span>
        {counts[tab.id] && <span className="shrink-0 text-meta tabular-nums text-ink-3">{counts[tab.id]}</span>}
      </button>;
    })}
  </div>;
}
