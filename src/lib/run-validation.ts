import { parseAllowedOrigins } from "./browser-task";
import type { WorkflowGraph } from "./workflow-graph";

export type RunValidationIssue = { nodeId: string; message: string };

// Pre-run graph checks that produce actionable, node-level errors before any
// execution side effects. Keep this pure so both the server (authoritative) and
// tests can rely on the same rules.
export function validateWorkflowForRun(graph: WorkflowGraph): RunValidationIssue[] {
  const issues: RunValidationIssue[] = [];
  for (const node of graph.nodes as Array<{
    id: string;
    type: string;
    data: { label?: string; allowedOrigins?: string; inputs?: Array<{ type: string; value: string }> };
  }>) {
    const chatAttachment = node.type === "file"
      ? (node.data as { chatAttachmentKey?: string; chatAttachmentImported?: boolean })
      : null;
    if (chatAttachment?.chatAttachmentKey && chatAttachment.chatAttachmentImported !== true) {
      const label = node.data.label?.trim() || node.id;
      issues.push({
        nodeId: node.id,
        message: `The chat attachment for "${label}" has not finished importing. Retry the import before running.`,
      });
    }
    if (node.type !== "browser-task") continue;
    const hasSecretInput = (node.data.inputs ?? []).some(
      (input) => input.type === "secret" && String(input.value ?? "").trim() !== "",
    );
    const allowed = parseAllowedOrigins(String(node.data.allowedOrigins ?? ""));
    if (hasSecretInput && allowed.length === 0) {
      const label = node.data.label?.trim() || node.id;
      issues.push({
        nodeId: node.id,
        message: `"${label}" has secret inputs but no allowed origin. Add the allowed origin for your secret inputs before running.`,
      });
    }
  }
  return issues;
}

export function assertRunnableWorkflow(graph: WorkflowGraph): void {
  const issues = validateWorkflowForRun(graph);
  if (issues.length > 0) {
    throw new Error(issues[0].message);
  }
}
