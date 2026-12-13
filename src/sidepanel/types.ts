export type WorkspaceTab = "transcript" | "notes" | "fact-checks";
export type SourceKind = "youtube" | "tab-audio" | "unknown";

export type SessionOption = { id: string; title: string; sourceUrl: string; createdAt?: string };

export type Verdict = "supported" | "contradicted" | "mixed" | "unverified";
export type FactCheckSource = { title: string; url: string; snippet: string };
export type FactCheck = {
  id: string;
  claim: string;
  verdict: Verdict | string;
  explanation: string;
  confidence: "low" | "medium" | "high" | string;
  sources: FactCheckSource[];
};

export type Capabilities = { deepgram_enabled: boolean; tavily_enabled: boolean; deepseek_enabled: boolean };

export type BackendState = "checking" | "online" | "offline";
/** "on": usable, "off": backend reachable but key missing, "offline": backend unreachable, "checking": not known yet. */
export type Availability = "on" | "off" | "offline" | "checking";

export type CaptureState = "idle" | "connecting" | "streaming" | "reconnecting" | "stopped" | "error";
export type CaptionStatus = { enabled: boolean; message: string };

export type ExportFormat = "markdown" | "json";
