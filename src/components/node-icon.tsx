import {
  ArrowRightCircle,
  BrainCircuit,
  FileCog,
  FileText,
  MousePointerClick,
  Repeat,
  Split,
  TextCursorInput,
  UserCheck,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { WorkflowNodeType } from "@/lib/workflow-graph";
import { cn } from "@/lib/utils";

type NodeVisual = { icon: LucideIcon; label: string; chipClass: string; glyphClass: string; panelChipClass: string };

// FlowAI-style icon chips: small rounded square, tinted background per type.
// `glyphClass` is the dark-surface variant used when icons render without a chip.
// `panelChipClass` is the dark-surface tinted chip used on dark panels (#1B1B1B).
export const nodeVisuals: Record<WorkflowNodeType, NodeVisual> = {
  trigger: { icon: Zap, label: "Trigger", chipClass: "bg-amber-100 text-amber-700", glyphClass: "text-amber-400", panelChipClass: "bg-amber-400/15 text-amber-300" },
  input: { icon: TextCursorInput, label: "Input", chipClass: "bg-sky-100 text-sky-700", glyphClass: "text-sky-400", panelChipClass: "bg-sky-400/15 text-sky-300" },
  "browser-task": { icon: MousePointerClick, chipClass: "bg-blue-100 text-blue-700", glyphClass: "text-blue-400", label: "Browser Task", panelChipClass: "bg-blue-400/15 text-blue-300" },
  file: { icon: FileText, label: "File", chipClass: "bg-slate-100 text-slate-700", glyphClass: "text-slate-300", panelChipClass: "bg-slate-400/15 text-slate-300" },
  "process-file": { icon: FileCog, label: "Process File", chipClass: "bg-teal-100 text-teal-700", glyphClass: "text-teal-400", panelChipClass: "bg-teal-400/15 text-teal-300" },
  "llm-step": { icon: BrainCircuit, label: "LLM Step", chipClass: "bg-violet-100 text-violet-700", glyphClass: "text-violet-400", panelChipClass: "bg-violet-400/15 text-violet-300" },
  condition: { icon: Split, label: "Condition", chipClass: "bg-orange-100 text-orange-700", glyphClass: "text-orange-400", panelChipClass: "bg-orange-400/15 text-orange-300" },
  loop: { icon: Repeat, label: "Loop", chipClass: "bg-cyan-100 text-cyan-700", glyphClass: "text-cyan-400", panelChipClass: "bg-cyan-400/15 text-cyan-300" },
  "human-approval": { icon: UserCheck, label: "Human Approval", chipClass: "bg-green-100 text-green-700", glyphClass: "text-green-400", panelChipClass: "bg-green-400/15 text-green-300" },
  output: { icon: ArrowRightCircle, label: "Output", chipClass: "bg-indigo-100 text-indigo-700", glyphClass: "text-indigo-400", panelChipClass: "bg-indigo-400/15 text-indigo-300" },
};

export function nodeLabel(type: WorkflowNodeType): string {
  return nodeVisuals[type].label;
}

export function NodeIcon({
  type,
  className,
  chipClassName,
  variant = "chip",
}: {
  type: WorkflowNodeType;
  className?: string;
  chipClassName?: string;
  variant?: "chip" | "bare" | "panel" | "tile";
}) {
  const visual = nodeVisuals[type];
  const Icon = visual.icon;
  if (variant === "bare") {
    return <Icon className={cn("size-4", visual.glyphClass, className)} strokeWidth={2} />;
  }
  if (variant === "tile") {
    return <Icon className={cn("size-6 text-foreground/75", className)} strokeWidth={1.6} />;
  }
  if (variant === "panel") {
    return (
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-md",
          visual.panelChipClass,
          chipClassName,
        )}
      >
        <Icon className={cn("size-3.5", className)} strokeWidth={2} />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg",
        visual.chipClass,
        chipClassName,
      )}
    >
      <Icon className={cn("size-4", className)} strokeWidth={2} />
    </span>
  );
}
