import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import workflowComponent from "@convex-dev/workflow/test";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { createDefaultNodeData } from "../src/lib/workflow-graph";

const modules = import.meta.glob("./**/*.*s");
const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };
const identityB = { subject: "user_b", name: "Bob", email: "b@example.com" };

process.env.SECRET_VAULT_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
process.env.BROWSER_USE_API_KEY = "test-browser-use-key";
process.env.R2_ACCOUNT_ID = "test-account";
process.env.R2_BUCKET = "test-bucket";
process.env.R2_ACCESS_KEY_ID = "test-access-key";
process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";

// Captures every Browser Use call so tests can assert adapter mapping,
// secret bindings, and session reuse without a real account.
const { buCalls, buState, buFns } = vi.hoisted(() => ({
  buCalls: {
    createBodies: [] as Array<Record<string, unknown>>,
    listParams: [] as Array<Record<string, unknown>>,
    stopped: [] as string[],
  },
  buState: { runCounter: 0, failRunIds: [] as string[] },
  buFns: { captureCalls: [] as string[] },
}));

vi.mock("browser-use-sdk/v4", () => ({
  BrowserUse: class {
    profiles = {
      create: async (_body: { name?: string }) => ({ id: "profile-1" }),
    };
    runs = {
      create: async (body: Record<string, unknown>) => {
        buCalls.createBodies.push(body);
        buState.runCounter += 1;
        return { id: `run-${buState.runCounter}`, sessionId: "sess-1" };
      },
      waitForCompletion: async (runId: string) => {
        if (buState.failRunIds.includes(runId)) {
          return { id: runId, status: "failed", result: null, error: "captcha loop" };
        }
        return { id: runId, status: "completed", result: "Logged in and done", error: null };
      },
    };
    browsers = {
      list: async (params: Record<string, unknown>) => {
        buCalls.listParams.push(params);
        return { items: [{ id: "browser-1", status: "active", agentSessionId: "sess-1", cdpUrl: "wss://cdp.example.test" }] };
      },
      connect: async (_sessionId: string) => ({ url: "wss://cdp.example.test" }),
      stop: async (sessionId: string) => {
        buCalls.stopped.push(sessionId);
        return {};
      },
      get: async (_sessionId: string) => ({
        recordingUrl: "https://rec.example.test/video.mp4",
        recordingAvailable: true,
      }),
    };
  },
}));

// The real CDP screenshot would try a network WebSocket; stub it.
vi.mock("../src/lib/cdp-screenshot", () => ({
  captureCdpScreenshot: vi.fn(async (url: string) => {
    buFns.captureCalls.push(url);
    return "data:image/jpeg;base64,shot";
  }),
}));

function browserNode(id: string, goal: string, secretRef: string) {
  return {
    id,
    type: "browser-task" as const,
    position: { x: 0, y: 0 },
    data: {
      ...createDefaultNodeData("browser-task"),
      goal,
      allowedOrigins: "https://portal.example.com",
      inputs: [{ id: "pw", label: "Password", type: "secret" as const, value: secretRef }],
    },
  };
}

async function makeGraphWithTwoBrowserTasks(t: ReturnType<typeof convexTest>) {
  const asA = t.withIdentity(identityA);
  const workflowId = await asA.mutation(api.workflows.create, { name: "Browser flow" });
  const refA = await asA.action(api.secretsActions.setSecret, {
    workflowId,
    nodeId: "bA",
    inputId: "pw",
    plaintext: "hunter2-A",
  });
  const refB = await asA.action(api.secretsActions.setSecret, {
    workflowId,
    nodeId: "bB",
    inputId: "pw",
    plaintext: "hunter2-B",
  });
  const graph = {
    nodes: [
      {
        id: "t1",
        type: "trigger" as const,
        position: { x: 0, y: 0 },
        data: { ...createDefaultNodeData("trigger"), triggerKind: "manual" as const },
      },
      browserNode("bA", "Log in to the portal", refA.ref),
      browserNode("bB", "Export the report while still logged in", refB.ref),
      {
        id: "out1",
        type: "output" as const,
        position: { x: 0, y: 300 },
        data: { ...createDefaultNodeData("output"), goal: "Show results" },
      },
    ],
    edges: [
      { id: "e1", source: "t1", target: "bA" },
      { id: "e2", source: "bA", target: "bB" },
      { id: "e3", source: "bB", target: "out1" },
    ],
  };
  await asA.mutation(api.workflows.saveGraph, { id: workflowId, graph });
  return workflowId;
}

describe("browser task execution", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    buCalls.createBodies = [];
    buCalls.listParams = [];
    buCalls.stopped = [];
    buState.runCounter = 0;
    buState.failRunIds = [];
    buFns.captureCalls = [];
    // Browser actions PUT screenshots to R2 via presigned URLs.
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    vi.useRealTimers();
  });

  it("runs two browser tasks in one run sharing profile and session, injecting secrets via bindings", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const workflowId = await makeGraphWithTwoBrowserTasks(t);
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const run = await asA.query(api.runs.get, { runId });
    expect(run?.status).toBe("succeeded");

    // Profile created once and shared; in-run session reuse is asserted via
    // createBodies below. Finalize clears the stored session after the run
    // (restarts start a fresh session; the profile keeps cookies).
    const browserCtx = await asA.query(internal.runs.getBrowserContext, { runId });
    expect(browserCtx?.browserProfileId).toBe("profile-1");
    expect(browserCtx?.browserSessionId).toBeUndefined();

    // Node A starts a new session; node B reuses the stored session id.
    expect(buCalls.createBodies).toHaveLength(2);
    expect(buCalls.createBodies[0].sessionId).toBeUndefined();
    expect(buCalls.createBodies[1].sessionId).toBe("sess-1");
    // Both pin the same profile so logins persist across nodes.
    expect(buCalls.createBodies[0].browserSettings).toMatchObject({ profileId: "profile-1" });
    expect(buCalls.createBodies[1].browserSettings).toMatchObject({ profileId: "profile-1" });
    // Secrets travel only via bindings, never as prompt plaintext.
    for (const [i, body] of buCalls.createBodies.entries()) {
      const plaintext = i === 0 ? "hunter2-A" : "hunter2-B";
      expect(String(body.task)).not.toContain(plaintext);
      const bindings = body.secretBindings as Array<Record<string, unknown>>;
      expect(bindings).toHaveLength(1);
      expect(bindings[0].source).toMatchObject({ type: "inline", value: plaintext });
      expect(bindings[0].allowedDomains).toEqual(["portal.example.com"]);
    }

    const steps = await asA.query(api.runs.listSteps, { runId });
    const browserSteps = steps.filter((s) => s.nodeType === "browser-task");
    expect(browserSteps).toHaveLength(2);
    expect(browserSteps.every((s) => s.status === "succeeded")).toBe(true);
    for (const step of browserSteps) {
      expect(step.artifacts).toMatchObject({
        profileId: "profile-1",
        sessionId: "sess-1",
        recordingUrl: "https://rec.example.test/video.mp4",
      });
      // Screenshots are stored as owner-scoped R2 keys, never data URLs.
      expect(step.artifacts?.screenshotKey).toMatch(/^u\//);
      expect(JSON.stringify(step.artifacts)).not.toContain("data:image");
    }
    // Run finalize stopped the shared browser exactly once.
    expect(buCalls.stopped).toEqual(["browser-1"]);
  });

  it("marks the node failed with artifacts and the agent error when the agent fails", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);

    const workflowId = await makeGraphWithTwoBrowserTasks(t);
    // First created run (node bA) will fail.
    buState.failRunIds = ["run-1"];

    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const run = await asA.query(api.runs.get, { runId });
    expect(run?.status).toBe("failed");

    const steps = await asA.query(api.runs.listSteps, { runId });
    const failedStep = steps.find((s) => s.nodeId === "bA");
    expect(failedStep?.status).toBe("failed");
    expect(failedStep?.error).toContain("captcha loop");
    // Failure still surfaces the artifacts (screenshot in R2, session).
    expect(failedStep?.artifacts).toMatchObject({
      screenshotKey: expect.stringMatching(/^u\//),
      sessionId: "sess-1",
    });
    // Recording still attached by finalize for inspection.
    expect(failedStep?.artifacts?.recordingUrl).toBe("https://rec.example.test/video.mp4");
  });

  it("serves screenshots only to the run owner", async () => {
    const t = convexTest(schema, modules);
    workflowComponent.register(t);
    const asA = t.withIdentity(identityA);
    const asB = t.withIdentity(identityB);

    const workflowId = await makeGraphWithTwoBrowserTasks(t);
    const runId = await asA.mutation(api.runEngine.start, { workflowId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const ownerUrl = await asA.action(api.runScreenshots.getScreenshotUrl, { runId, nodeId: "bA" });
    expect(ownerUrl).toBeTypeOf("string");
    expect(ownerUrl).toContain("test-bucket");
    expect(ownerUrl).toContain("X-Amz-Signature");

    const otherUrl = await asB.action(api.runScreenshots.getScreenshotUrl, { runId, nodeId: "bA" });
    expect(otherUrl).toBeNull();

    const missing = await asA.action(api.runScreenshots.getScreenshotUrl, { runId, nodeId: "out1" });
    expect(missing).toBeNull();
  });
});
