import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import {
  createEmptyWorkflowGraph,
  workflowGraphSchema,
} from "../src/lib/workflow-graph";

async function requireIdentity(ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new Error("Unauthenticated");
  }
  return identity;
}

function parseGraph(graph: unknown) {
  const result = workflowGraphSchema.safeParse(graph);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    const message = issue?.message ?? "invalid graph";
    throw new Error(`Invalid workflow graph${path}: ${message}`);
  }
  return result.data;
}

export const create = mutation({
  args: { name: v.string() },
  returns: v.id("workflows"),
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx);
    const now = Date.now();
    return await ctx.db.insert("workflows", {
      ownerSubject: identity.subject,
      name: args.name.trim() || "Untitled workflow",
      graph: createEmptyWorkflowGraph(),
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const listMine = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("workflows"),
      _creationTime: v.number(),
      name: v.string(),
      updatedAt: v.number(),
      graph: v.any(),
    }),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return [];
    }
    const rows = await ctx.db
      .query("workflows")
      .withIndex("by_owner", (q) => q.eq("ownerSubject", identity.subject))
      .order("desc")
      .collect();
    return rows.map((row) => ({
      _id: row._id,
      _creationTime: row._creationTime,
      name: row.name,
      updatedAt: row.updatedAt,
      graph: row.graph,
    }));
  },
});


export const getForOwner = internalQuery({
  args: { id: v.id("workflows"), ownerSubject: v.string() },
  returns: v.union(v.null(), v.object({ _id: v.id("workflows"), ownerSubject: v.string() })),
  handler: async (ctx, args) => {
    const workflow = await ctx.db.get(args.id);
    if (!workflow || workflow.ownerSubject !== args.ownerSubject) return null;
    return { _id: workflow._id, ownerSubject: workflow.ownerSubject };
  },
});
export const get = query({
  args: { id: v.id("workflows") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("workflows"),
      _creationTime: v.number(),
      ownerSubject: v.string(),
      name: v.string(),
      graph: v.any(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return null;
    }
    const workflow = await ctx.db.get(args.id);
    if (!workflow || workflow.ownerSubject !== identity.subject) {
      return null;
    }
    return workflow;
  },
});

export const saveGraph = mutation({
  args: { id: v.id("workflows"), graph: v.any() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx);
    const workflow = await ctx.db.get(args.id);
    if (!workflow || workflow.ownerSubject !== identity.subject) {
      throw new Error("Workflow not found");
    }
    const graph = parseGraph(args.graph);
    await ctx.db.patch(args.id, { graph, updatedAt: Date.now() });
    return null;
  },
});

export const rename = mutation({
  args: { id: v.id("workflows"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx);
    const workflow = await ctx.db.get(args.id);
    if (!workflow || workflow.ownerSubject !== identity.subject) {
      throw new Error("Workflow not found");
    }
    await ctx.db.patch(args.id, { name: args.name.trim() || "Untitled workflow", updatedAt: Date.now() });
    return null;
  },
});
