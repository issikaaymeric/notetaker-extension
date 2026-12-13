import type { ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";

export function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <div className="flex flex-col items-start gap-2 px-4 py-10">
    <div className="text-ink-3" aria-hidden="true">{icon}</div>
    <h3 className="font-serif text-[17px] font-semibold leading-snug text-ink">{title}</h3>
    <p className="max-w-[34ch] text-ui text-ink-2">{description}</p>
    {action && <div className="mt-2">{action}</div>}
  </div>;
}

/** A restrained inline notice: hairline box, bold lead-in, no tinted background. */
export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn"; title: string; children?: ReactNode }) {
  const Icon = tone === "warn" ? AlertTriangle : Info;
  return <div role={tone === "warn" ? "alert" : "note"} className={"flex gap-2.5 border-l-2 py-1 pl-3 " + (tone === "warn" ? "border-verdict-mixed" : "border-ink-3")}>
    <Icon size={14} className={"mt-0.5 shrink-0 " + (tone === "warn" ? "text-verdict-mixed" : "text-ink-3")} aria-hidden="true"/>
    <div className="min-w-0">
      <p className="text-ui font-semibold text-ink">{title}</p>
      {children && <p className="mt-0.5 text-meta text-ink-2">{children}</p>}
    </div>
  </div>;
}

export function PanelHeader({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) {
  return <div className="flex shrink-0 items-end justify-between gap-3 border-b border-rule bg-paper px-4 pb-2.5 pt-3">
    <div className="min-w-0">
      <h2 className="font-serif text-[19px] font-semibold leading-tight text-ink">{title}</h2>
      {meta && <p className="mt-0.5 text-meta tabular-nums text-ink-3">{meta}</p>}
    </div>
    {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
  </div>;
}
