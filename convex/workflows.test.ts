import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { createDefaultNodeData, createEmptyWorkflowGraph } from "../src/lib/workflow-graph";

const modules = import.meta.glob("./**/*.*s");

const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };
const identityB = { subject: "user_b", name: "Bob", email: "b@example.com" };

describe("workflows", () => {
  it("creates a workflow scoped to the authenticated user and lists only mine", async () => {
    const t = convexTest(schema, modules);
    const asA = t.withIdentity(identityA);
    const asB = t.withIdentity(identityB);

    const id = await asA.mutation(api.workflows.create, { name: "My flow" });

    const mine = await asA.query(api.workflows.listMine, {});
    expect(mine).toHaveLength(1);
    expect(mine[0]._id).toBe(id);
    expect(mine[0].name).toBe("My flow");
    expect(mine[0].graph).toEqual(createEmptyWorkflowGraph());

    const theirs = await asB.query(api.workflows.listMine, {});
    expect(theirs).toEqual([]);
    expect(await asB.query(api.workflows.get, { id })).toBeNull();
  });

  it("saves a valid graph and reloads it", async () => {
    const t = convexTest(schema, modules);
    const asA = t.withIdentity(identityA);
    const id = await asA.mutation(api.workflows.create, { name: "Flow" });

    const graph = {
      nodes: [
        {
          id: "n1",
          type: "browser-task" as const,
          position: { x: 10, y: 20 },
          data: {
            ...createDefaultNodeData("browser-task"),
            goal: "Do the thing",
            allowedOrigins: "example.com",
          },
        },
      ],
      edges: [],
    };

    await asA.mutation(api.workflows.saveGraph, { id, graph });
    const loaded = await asA.query(api.workflows.get, { id });
    expect(loaded?.graph).toEqual(graph);
  });

  it("rejects an invalid graph with a clear error", async () => {
    const t = convexTest(schema, modules);
    const asA = t.withIdentity(identityA);
    const id = await asA.mutation(api.workflows.create, { name: "Flow" });

    await expect(
      asA.mutation(api.workflows.saveGraph, {
        id,
        graph: {
          nodes: [
            {
              id: "n1",
              type: "browser-task",
              position: { x: 0, y: 0 },
              data: { label: "Browser Task", goal: "x", inputs: [] }, // missing allowedOrigins
            },
          ],
          edges: [],
        },
      }),
    ).rejects.toThrow(/invalid workflow graph/i);
  });
});
