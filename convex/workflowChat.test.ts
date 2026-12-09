import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };
const identityB = { subject: "user_b", name: "Bob", email: "b@example.com" };

async function createWorkflow(
  t: ReturnType<typeof convexTest>,
  identity: typeof identityA,
) {
  const asUser = t.withIdentity(identity);
  return await asUser.mutation(api.workflows.create, { name: "Flow" });
}

async function addMessage(
  t: ReturnType<typeof convexTest>,
  identity: typeof identityA,
  workflowId: Id<"workflows">,
  role: "user" | "assistant",
  text: string,
) {
  const asUser = t.withIdentity(identity);
  return await asUser.mutation(api.workflowChat.addMessage, { workflowId, role, text });
}

describe("workflowChat.replaceLatestAssistant", () => {
  let t: ReturnType<typeof convexTest>;
  let workflowId: Id<"workflows">;

  beforeEach(async () => {
    t = convexTest(schema, modules);
    workflowId = await createWorkflow(t, identityA);
  });

  it("replaces the newest assistant message text in place", async () => {
    const asA = t.withIdentity(identityA);
    await addMessage(t, identityA, workflowId, "user", "Build it");
    const first = await addMessage(t, identityA, workflowId, "assistant", "Old answer");
    const second = await addMessage(t, identityA, workflowId, "assistant", "Older answer kept");

    await asA.mutation(api.workflowChat.replaceLatestAssistant, {
      workflowId,
      text: "New regenerated answer",
    });

    const rows = await asA.query(api.workflowChat.listForWorkflow, { workflowId });
    const assistantRows = rows.filter((r) => r.role === "assistant");
    expect(assistantRows).toHaveLength(2);
    const texts = assistantRows.map((r) => r.text);
    expect(texts).toContain("Old answer");
    expect(texts).toContain("New regenerated answer");
    expect(texts).not.toContain("Older answer kept");
    // The newest row (by creation order) is the replaced one.
    const newest = rows[rows.length - 1];
    expect(newest._id).toBe(second);
    expect(newest.text).toBe("New regenerated answer");
    expect(newest.role).toBe("assistant");
  });

  it("keeps user messages untouched", async () => {
    const asA = t.withIdentity(identityA);
    await addMessage(t, identityA, workflowId, "user", "User prompt");
    await addMessage(t, identityA, workflowId, "assistant", "Answer");

    await asA.mutation(api.workflowChat.replaceLatestAssistant, {
      workflowId,
      text: "Better answer",
    });

    const rows = await asA.query(api.workflowChat.listForWorkflow, { workflowId });
    expect(rows).toHaveLength(2);
    expect(rows[0].role).toBe("user");
    expect(rows[0].text).toBe("User prompt");
    expect(rows[1].text).toBe("Better answer");
  });

  it("inserts an assistant row when none exists (recovered failed first send)", async () => {
    const asA = t.withIdentity(identityA);
    await addMessage(t, identityA, workflowId, "user", "User prompt");

    await asA.mutation(api.workflowChat.replaceLatestAssistant, {
      workflowId,
      text: "Late answer",
    });

    const rows = await asA.query(api.workflowChat.listForWorkflow, { workflowId });
    expect(rows).toHaveLength(2);
    expect(rows[1].role).toBe("assistant");
    expect(rows[1].text).toBe("Late answer");
  });

  it("is owner-scoped: another user gets Workflow not found", async () => {
    const asB = t.withIdentity(identityB);
    await expect(
      asB.mutation(api.workflowChat.replaceLatestAssistant, {
        workflowId,
        text: "hijack",
      }),
    ).rejects.toThrow(/Workflow not found/);
  });
});
