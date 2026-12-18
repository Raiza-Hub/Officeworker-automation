export type RunStepInput = {
  _id: string;
  nodeId: string;
  nodeType: string;
  label: string;
  order: number;
  status: string;
  logs: string[];
  output?: unknown;
  error?: string;
  attempts: number;
  startedAt?: number;
  finishedAt?: number;
};

export type StepOutcome = "succeeded" | "failed" | "skipped" | "pending";

export type StepEventSummary = {
  id: string;
  nodeId: string;
  nodeType: string;
  label: string;
  status: string;
  outcome: StepOutcome;
  statusLabel: string;
  summary: string;
  errorDetail: string | null;
  durationText: string | null;
  attempts: number;
  logs: string[];
};

export type RunSummary = {
  outcome: "succeeded" | "failed" | "pending";
  headline: string;
  subtitle: string;
  failureReason: string | null;
  totalDurationText: string | null;
  events: StepEventSummary[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatDurationMs(ms: number): string {
  const clamped = Math.max(0, ms);
  return clamped < 1000 ? `${clamped}ms` : `${(clamped / 1000).toFixed(1)}s`;
}

export function formatStepDurationText(step: Pick<RunStepInput, "startedAt" | "finishedAt">): string | null {
  if (step.startedAt === undefined || step.finishedAt === undefined) return null;
  return formatDurationMs(step.finishedAt - step.startedAt);
}

function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function formatPlainValue(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (
      depth === 0 &&
      ((trimmed.startsWith("{") && trimmed.endsWith("}")) ||
        (trimmed.startsWith("[") && trimmed.endsWith("]")))
    ) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        const formatted = formatPlainValue(parsed, depth + 1);
        if (formatted) return formatted;
      } catch {
        // Not valid JSON; fall through as regular text.
      }
    }
    return normalizeText(trimmed);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    if (depth >= 2) return `${value.length} ${value.length === 1 ? "item" : "items"}`;
    const parts = value
      .slice(0, 3)
      .map((item) => formatPlainValue(item, depth + 1))
      .filter(Boolean);
    if (parts.length === 0) return `${value.length} ${value.length === 1 ? "item" : "items"}`;
    const suffix = value.length > 3 ? `, and ${value.length - 3} more` : "";
    return `${parts.join(", ")}${suffix}`;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== "");
    if (entries.length === 0) return "";
    if (depth >= 2) return `${entries.length} ${entries.length === 1 ? "field" : "fields"}`;
    const parts = entries.slice(0, 4).map(([k, v]) => {
      const formatted = formatPlainValue(v, depth + 1);
      return formatted ? `${k}: ${formatted}` : "";
    }).filter(Boolean);
    const suffix = entries.length > 4 ? ` (+${entries.length - 4} more)` : "";
    return `${parts.join(" · ")}${suffix}`;
  }
  return "";
}

function stepOutcomeForStatus(status: string): StepOutcome {
  if (status === "succeeded") return "succeeded";
  if (status === "failed" || status === "rejected") return "failed";
  if (status === "skipped") return "skipped";
  return "pending";
}

function stepStatusLabel(status: string): string {
  switch (status) {
    case "succeeded":
      return "Succeeded";
    case "failed":
      return "Failed";
    case "rejected":
      return "Rejected";
    case "skipped":
      return "Skipped";
    case "awaiting_approval":
      return "Awaiting approval";
    case "running":
      return "Running";
    case "queued":
      return "Queued";
    default:
      return status.replaceAll("_", " ");
  }
}

function summarizeStepBody(step: RunStepInput, outcome: StepOutcome): { summary: string; errorDetail: string | null } {
  const out = step.output;
  const errText = step.error?.trim() || (isRecord(out) && typeof out.error === "string" ? out.error.trim() : "");

  if (outcome === "skipped") {
    const reason = isRecord(out) && typeof out.reason === "string" ? out.reason.trim() : "";
    return {
      summary: reason ? normalizeText(reason) : "Skipped",
      errorDetail: null,
    };
  }

  if (outcome === "failed") {
    const reason =
      errText ||
      (isRecord(out) && typeof out.reason === "string" ? out.reason.trim() : "") ||
      (step.status === "rejected" ? "Approval rejected." : "Step failed.");
    return {
      summary: "",
      errorDetail: normalizeText(reason),
    };
  }

  switch (step.nodeType) {
    case "trigger":
      return { summary: "", errorDetail: null };

    case "input": {
      const values = isRecord(out) && isRecord(out.values) ? out.values : null;
      if (!values) return { summary: "Collected workflow inputs.", errorDetail: null };
      const entries = Object.entries(values).filter(([, v]) => String(v ?? "").trim() !== "");
      if (entries.length === 0) return { summary: "No input values provided.", errorDetail: null };
      const preview = entries
        .slice(0, 3)
        .map(([k, v]) => `${k}: ${formatPlainValue(v, 1)}`)
        .join(" · ");
      const extra = entries.length > 3 ? ` (+${entries.length - 3} more)` : "";
      return {
        summary: `Provided ${entries.length} ${entries.length === 1 ? "input" : "inputs"} — ${preview}${extra}`,
        errorDetail: null,
      };
    }

    case "file": {
      const files = isRecord(out) && Array.isArray(out.files) ? out.files : [];
      if (files.length === 0) return { summary: "No file was attached.", errorDetail: null };
      const names = files
        .map((f) => (isRecord(f) && typeof f.name === "string" ? f.name : "file"))
        .join(", ");
      return {
        summary: `Attached ${names}.`,
        errorDetail: null,
      };
    }

    case "process-file": {
      if (isRecord(out)) {
        const fileName = isRecord(out.file) && typeof out.file.name === "string" ? out.file.name : null;
        const procSummary = typeof out.summary === "string" ? out.summary.trim() : "";
        if (fileName && procSummary) {
          return { summary: `Created ${fileName} — ${normalizeText(procSummary)}`, errorDetail: null };
        }
        if (procSummary) return { summary: normalizeText(procSummary), errorDetail: null };
        if (fileName) return { summary: `Created ${fileName}.`, errorDetail: null };
      }
      return { summary: "Processed file.", errorDetail: null };
    }

    case "browser-task": {
      if (isRecord(out)) {
        const resultText = formatPlainValue(out.result);
        if (resultText) return { summary: resultText, errorDetail: null };
      }
      const fallback = formatPlainValue(out);
      return { summary: fallback || "Completed browser task.", errorDetail: null };
    }

    case "llm-step": {
      if (isRecord(out)) {
        const resultText = formatPlainValue(out.result);
        if (resultText) return { summary: resultText, errorDetail: null };
      }
      const fallback = formatPlainValue(out);
      return { summary: fallback || "Generated analysis.", errorDetail: null };
    }

    case "condition": {
      if (isRecord(out)) {
        const branch = typeof out.branch === "string" ? out.branch : null;
        const reason = typeof out.reason === "string" ? out.reason.trim() : "";
        if (branch) {
          const label = branch === "true" ? "True" : branch === "false" ? "False" : branch;
          return {
            summary: reason ? `Chose ${label} branch — ${normalizeText(reason)}` : `Chose ${label} branch.`,
            errorDetail: null,
          };
        }
      }
      return { summary: "Evaluated condition.", errorDetail: null };
    }

    case "human-approval": {
      if (isRecord(out)) {
        const note = typeof out.note === "string" ? out.note.trim() : "";
        if (out.approved === true) {
          return {
            summary: note ? `Approved — ${normalizeText(note)}` : "Approved to continue.",
            errorDetail: null,
          };
        }
      }
      return { summary: "Approved to continue.", errorDetail: null };
    }

    case "loop": {
      if (isRecord(out)) {
        const count =
          typeof out.count === "number"
            ? out.count
            : Array.isArray(out.results)
              ? out.results.length
              : Array.isArray(out.items)
                ? out.items.length
                : null;
        if (count !== null) {
          return {
            summary: `Processed ${count} ${count === 1 ? "item" : "items"}.`,
            errorDetail: null,
          };
        }
      }
      return { summary: "Completed loop.", errorDetail: null };
    }

    case "output": {
      return { summary: "", errorDetail: null };
    }

    default: {
      if (isRecord(out) && out.placeholder === true) {
        return { summary: "Step completed.", errorDetail: null };
      }
      const lastLog = step.logs.length > 0 ? step.logs[step.logs.length - 1] : "";
      const fallback = formatPlainValue(out) || (lastLog ? normalizeText(lastLog) : "");
      return { summary: fallback || "Step completed.", errorDetail: null };
    }
  }
}

export function summarizeStepEvent(step: RunStepInput): StepEventSummary {
  const outcome = stepOutcomeForStatus(step.status);
  const { summary, errorDetail } = summarizeStepBody(step, outcome);

  return {
    id: step._id,
    nodeId: step.nodeId,
    nodeType: step.nodeType,
    label: step.label,
    status: step.status,
    outcome,
    statusLabel: stepStatusLabel(step.status),
    summary,
    errorDetail,
    durationText: formatStepDurationText(step),
    attempts: step.attempts,
    logs: step.logs,
  };
}

export function summarizeRun(steps: RunStepInput[], runStatus?: string): RunSummary {
  const ordered = [...steps].sort((a, b) => a.order - b.order);
  const events = ordered.map(summarizeStepEvent);

  const succeededCount = events.filter((e) => e.outcome === "succeeded").length;
  const failedEvents = events.filter((e) => e.outcome === "failed");
  const skippedCount = events.filter((e) => e.outcome === "skipped").length;

  const startTimes = ordered.map((s) => s.startedAt).filter((t): t is number => typeof t === "number");
  const endTimes = ordered.map((s) => s.finishedAt).filter((t): t is number => typeof t === "number");
  const totalDurationText =
    startTimes.length > 0 && endTimes.length > 0
      ? formatDurationMs(Math.max(...endTimes) - Math.min(...startTimes))
      : null;

  const isFailed = runStatus === "failed" || failedEvents.length > 0;
  const isSucceeded = !isFailed && runStatus === "succeeded";

  if (isFailed) {
    const firstFailure = failedEvents[0];
    const parts = [`${succeededCount} ${succeededCount === 1 ? "step" : "steps"} completed`];
    if (firstFailure) parts.unshift(`Stopped at ${firstFailure.label}`);
    if (totalDurationText) parts.push(totalDurationText);

    return {
      outcome: "failed",
      headline: "Run failed",
      subtitle: parts.join(" · "),
      failureReason: firstFailure?.errorDetail ?? firstFailure?.summary ?? "One or more steps failed.",
      totalDurationText,
      events,
    };
  }

  if (isSucceeded) {
    const activeTotal = events.length - skippedCount;
    const parts = [`${succeededCount} of ${activeTotal} ${activeTotal === 1 ? "step" : "steps"} completed`];
    if (skippedCount > 0) parts.push(`${skippedCount} skipped`);
    if (totalDurationText) parts.push(totalDurationText);

    return {
      outcome: "succeeded",
      headline: "Run succeeded",
      subtitle: parts.join(" · "),
      failureReason: null,
      totalDurationText,
      events,
    };
  }

  return {
    outcome: "pending",
    headline: runStatus ? "Run in progress" : "Ready to run",
    subtitle: runStatus
      ? "Summary will appear once the workflow finishes."
      : "Run the workflow to see a summary of what happened.",
    failureReason: null,
    totalDurationText,
    events,
  };
}
