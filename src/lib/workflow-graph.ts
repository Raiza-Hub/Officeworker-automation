import { z } from "zod";

export const workflowNodeTypes = [
  "trigger",
  "input",
  "browser-task",
  "file",
  "process-file",
  "llm-step",
  "condition",
  "loop",
  "human-approval",
  "output",
] as const;

export type WorkflowNodeType = (typeof workflowNodeTypes)[number];

export const goalBearingNodeTypes = [
  "browser-task",
  "process-file",
  "llm-step",
  "condition",
  "loop",
  "human-approval",
] as const;

const goalBearingSet = new Set<string>(goalBearingNodeTypes);

export function isGoalBearingType(type: string): boolean {
  return goalBearingSet.has(type);
}

export const customInputTypeSchema = z.enum(["text", "number", "secret", "file"]);
export type CustomInputType = z.infer<typeof customInputTypeSchema>;

export const customInputSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  type: customInputTypeSchema,
  value: z.string(),
});
export type CustomInput = z.infer<typeof customInputSchema>;

const baseFields = {
  label: z.string(),
  inputs: z.array(customInputSchema).default([]),
};

const goalField = { goal: z.string().min(1, "Goal is required") };

const triggerDataSchema = z.object({
  ...baseFields,
  triggerKind: z.enum(["manual", "schedule"]).default("manual"),
});

const inputDataSchema = z.object({
  ...baseFields,
});

const browserTaskDataSchema = z.object({
  ...baseFields,
  ...goalField,
  allowedOrigins: z.string(),
});

const fileDataSchema = z.object({
  ...baseFields,
  chatAttachmentKey: z.string().min(1).optional(),
  chatAttachmentImported: z.boolean().optional(),
});

const goalOnlyDataSchema = z.object({
  ...baseFields,
  ...goalField,
});

const outputDataSchema = z.object({
  label: z.string(),
});

const nodeDataSchemas = {
  trigger: triggerDataSchema,
  input: inputDataSchema,
  "browser-task": browserTaskDataSchema,
  file: fileDataSchema,
  "process-file": goalOnlyDataSchema,
  "llm-step": goalOnlyDataSchema,
  condition: goalOnlyDataSchema,
  loop: goalOnlyDataSchema,
  "human-approval": goalOnlyDataSchema,
  output: outputDataSchema,
} satisfies Record<WorkflowNodeType, z.ZodTypeAny>;

const nodeSchemaFor = <T extends WorkflowNodeType>(type: T) =>
  z.object({
    id: z.string().min(1),
    type: z.literal(type),
    position: z.object({ x: z.number(), y: z.number() }),
    data: nodeDataSchemas[type],
  });

export const workflowNodeSchema = z.discriminatedUnion("type", [
  nodeSchemaFor("trigger"),
  nodeSchemaFor("input"),
  nodeSchemaFor("browser-task"),
  nodeSchemaFor("file"),
  nodeSchemaFor("process-file"),
  nodeSchemaFor("llm-step"),
  nodeSchemaFor("condition"),
  nodeSchemaFor("loop"),
  nodeSchemaFor("human-approval"),
  nodeSchemaFor("output"),
]);

export type WorkflowNode = z.infer<typeof workflowNodeSchema>;
export type WorkflowNodeData = WorkflowNode["data"];

export const workflowEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().optional(),
  targetHandle: z.string().optional(),
});
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;

export const workflowGraphSchema = z.object({
  nodes: z.array(workflowNodeSchema),
  edges: z.array(workflowEdgeSchema),
});
export type WorkflowGraph = z.infer<typeof workflowGraphSchema>;

export function createEmptyWorkflowGraph(): WorkflowGraph {
  return { nodes: [], edges: [] };
}

const defaultLabels: Record<WorkflowNodeType, string> = {
  trigger: "Trigger",
  input: "Input",
  "browser-task": "Browser Task",
  file: "File",
  "process-file": "Process File",
  "llm-step": "LLM Step",
  condition: "Condition",
  loop: "Loop",
  "human-approval": "Human Approval",
  output: "Output",
};

export function createDefaultNodeData(type: WorkflowNodeType): WorkflowNodeData {
  switch (type) {
    case "trigger":
      return { label: defaultLabels[type], triggerKind: "manual", inputs: [] };
    case "input":
      return { label: defaultLabels[type], inputs: [] };
    case "browser-task":
      return {
        label: defaultLabels[type],
        goal: "",
        allowedOrigins: "",
        inputs: [],
      };
    case "file":
      return { label: defaultLabels[type], inputs: [] };
    case "process-file":
    case "llm-step":
    case "condition":
    case "loop":
    case "human-approval":
      return { label: defaultLabels[type], goal: "", inputs: [] };
    case "output":
      return { label: defaultLabels[type] };
  }
}

export function createWorkflowNode(
  type: WorkflowNodeType,
  id: string,
  position: { x: number; y: number },
): WorkflowNode {
  return { id, type, position, data: createDefaultNodeData(type) } as WorkflowNode;
}
