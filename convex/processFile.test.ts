import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import workflowComponent from "@convex-dev/workflow/test";
import ExcelJS from "exceljs";
import { api } from "./_generated/api";
import schema from "./schema";
import { createDefaultNodeData } from "../src/lib/workflow-graph";

const modules = import.meta.glob("./**/*.*s");
const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };
const identityB = { subject: "user_b", name: "Bob", email: "b@example.com" };

process.env.R2_ACCOUNT_ID = "test-account";
process.env.R2_BUCKET = "test-bucket";
process.env.R2_ACCESS_KEY_ID = "test-access-key";
process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";
process.env.ZAI_API_KEY = "test-zai-key";
process.env.ZAI_BASE_URL = "https://api.z.ai/api/paas/v4";

async function makeXlsx(rows: (string | number)[][]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Data");
  for (const row of rows) sheet.addRow(row);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

// GLM decide response for the xlsx processing goal.
const GLM_DECISION = {
  operation: "write-rows",
  sheetName: "Data",
  header: ["item", "qty"],
  rows: [["Widget", 4]],
  note: "doubled the quantity",
};

async function uploadFileOnNode(
  t: ReturnType<typeof convexTest>,
  workflowId: string,
  nodeId: string,
): Promise<void> {
  const asA = t.withIdentity(identityA);
  const bytes = await makeXlsx([["item", "qty"], ["Widget", 2]]);
  const upload = await asA.action(api.filesActions.createUpload, {
    workflowId: workflowId as never,
    nodeId,
    name: "inventory.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: bytes.byteLength,
  });
  const put = await fetch(upload.uploadUrl, {
    method: "PUT",
    body: bytes as unknown as BodyInit,
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  });
  expect(put.status).toBe(200);
  await asA.mutation(api.files.completeUpload, { versionId: upload.versionId });
}

describe("process file execution", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // GET download (R2 presigned) -> xlsx bytes; POST GLM -> decision JSON; PUT upload -> ok.
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "POST" && url.includes("api.z.ai")) {
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(GLM_DECISION) } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (method === "PUT") return new Response(null, { status: 200 });
      if (method === "GET" && url.includes("test-bucket")) {
        return new Response((await makeXlsx([["item", "qty"], ["Widget", 2]])) as unknown as BodyInit, { status: 200 });
      }
      throw new Error(`Unexpected fetch ${method} ${url.slice(0, 80)}`);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    fetchSpy.mockRestore();
  });

  it("reads an upstream file, writes a new lineage version linked to its input", { timeout: 30000 }, async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const workflowId = await asA.mutation(api.workflows.create, { name: "Process flow" });
    await uploadFileOnNode(t, String(workflowId), "f1");

    const graph = {
      nodes: [
        {
          id: "t1",
          type: "trigger" as const,
          position: { x: 0, y: 0 },
          data: { ...createDefaultNodeData("trigger"), triggerKind: "manual" as const },
        },
        { id: "f1", type: "file" as const, position: { x: 0, y: 100 }, data: { ...createDefaultNodeData("file") } },
        {
          id: "p1",
          type: "process-file" as const,
          position: { x: 0, y: 200 },
          data: { ...createDefaultNodeData("process-file"), goal: "Double every quantity in the sheet" },
        },
        {
          id: "out1",
          type: "output" as const,
          position: { x: 0, y: 300 },
          data: { ...createDefaultNodeData("output"), goal: "Show results" },
        },
      ],
      edges: [
        { id: "e1", source: "t1", target: "f1" },
        { id: "e2", source: "f1", target: "p1" },
        { id: "e3", source: "p1", target: "out1" },
      ],
    };
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph });

    vi.useFakeTimers();
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimersAsync);
    vi.useRealTimers();

    const run = await asA.query(api.runs.get, { runId });
    expect(run?.status).toBe("succeeded");

    const steps = await asA.query(api.runs.listSteps, { runId });
    const p1 = steps.find((s) => s.nodeId === "p1");
    expect(p1?.status).toBe("succeeded");
    const output = p1?.output as { file?: { fileId: string; versionId: string; name: string; size: number } };
    expect(output?.file?.name).toBe("processed-inventory.xlsx");
    expect(output?.file?.size).toBeGreaterThan(0);

    // Lineage: new version on the process node, linked back to the input
    // version; the input version is untouched.
    const versions = await asA.query(api.files.listVersions, { fileId: output!.file!.fileId as never });
    expect(versions).toHaveLength(1);
    expect(versions[0].status).toBe("uploaded");
    expect(versions[0].derivedFrom).toBeDefined();
    expect(versions[0].sourceVersionIds).toHaveLength(1);

    // The GLM decide step saw the parsed sheet content.
    const glmCalls = fetchSpy.mock.calls.filter((call: unknown[]) => String(call[0]).includes("api.z.ai"));
    expect(glmCalls).toHaveLength(1);
    const body = JSON.parse(String((glmCalls[0][1] as RequestInit).body));
    expect(JSON.stringify(body)).toContain("Widget");
    expect(JSON.stringify(body)).toContain("Double every quantity");
  });

  it("fails with a clear error when no upstream file is connected", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const workflowId = await asA.mutation(api.workflows.create, { name: "No input flow" });
    const graph = {
      nodes: [
        {
          id: "t1",
          type: "trigger" as const,
          position: { x: 0, y: 0 },
          data: { ...createDefaultNodeData("trigger"), triggerKind: "manual" as const },
        },
        {
          id: "p1",
          type: "process-file" as const,
          position: { x: 0, y: 100 },
          data: { ...createDefaultNodeData("process-file"), goal: "Process nothing" },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "p1" }],
    };
    await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph });

    vi.useFakeTimers();
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimersAsync);
    vi.useRealTimers();

    const run = await asA.query(api.runs.get, { runId });
    expect(run?.status).toBe("failed");
    const steps = await asA.query(api.runs.listSteps, { runId });
    const p1 = steps.find((s) => s.nodeId === "p1");
    expect(p1?.status).toBe("failed");
    expect(p1?.error).toMatch(/no upstream file/i);
  });
});
