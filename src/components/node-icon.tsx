import {
  ArrowRightCircle,
  FileCog,
  FileText,
  GitBranch,
  Globe,
  LogIn,
  Repeat,
  Sparkles,
  UserCheck,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { WorkflowNodeType } from "@/lib/workflow-graph";
import { cn } from "@/lib/utils";

type NodeVisual = { icon: LucideIcon; label: string; chipClass: string };

// FlowAI-style icon chips: small rounded square, tinted background per type.
export const nodeVisuals: Record<WorkflowNodeType, NodeVisual> = {
  trigger: { icon: Zap, label: "Trigger", chipClass: "bg-amber-100 text-amber-700" },
  input: { icon: LogIn, label: "Input", chipClass: "bg-sky-100 text-sky-700" },
  "browser-task": { icon: Globe, chipClass: "bg-blue-100 text-blue-700", label: "Browser Task" },
  file: { icon: FileText, label: "File", chipClass: "bg-slate-100 text-slate-700" },
  "process-file": { icon: FileCog, label: "Process File", chipClass: "bg-teal-100 text-teal-700" },
  "llm-step": { icon: Sparkles, label: "LLM Step", chipClass: "bg-violet-100 text-violet-700" },
  condition: { icon: GitBranch, label: "Condition", chipClass: "bg-orange-100 text-orange-700" },
  loop: { icon: Repeat, label: "Loop", chipClass: "bg-cyan-100 text-cyan-700" },
  "human-approval": { icon: UserCheck, label: "Human Approval", chipClass: "bg-green-100 text-green-700" },
  output: { icon: ArrowRightCircle, label: "Output", chipClass: "bg-indigo-100 text-indigo-700" },
};

export function nodeLabel(type: WorkflowNodeType): string {
  return nodeVisuals[type].label;
}

export function NodeIcon({
  type,
  className,
  chipClassName,
}: {
  type: WorkflowNodeType;
  className?: string;
  chipClassName?: string;
}) {
  const visual = nodeVisuals[type];
  const Icon = visual.icon;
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
