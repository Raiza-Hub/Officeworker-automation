import { v } from "convex/values";

// Shared node-plan shape used by the run engine and the browser node action.
export const nodePlanValidator = v.object({
  nodeId: v.string(),
  nodeType: v.string(),
  label: v.string(),
  goal: v.optional(v.string()),
  allowedOrigins: v.optional(v.string()),
  inputs: v.array(
    v.object({ id: v.string(), label: v.string(), type: v.string(), value: v.string() }),
  ),
});

export type NodePlan = {
  nodeId: string;
  nodeType: string;
  label: string;
  goal?: string;
  allowedOrigins?: string;
  inputs: Array<{ id: string; label: string; type: string; value: string }>;
};
