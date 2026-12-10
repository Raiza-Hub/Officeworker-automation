import { describe, expect, it, vi } from "vitest";
import { runBrowserTask, type BrowserUseClientLike } from "./browser-task-runner";

const secretInput = { id: "pw", label: "Password", type: "secret", value: "vault:secret_123" };
const textInput = { id: "email", label: "Email", type: "text", value: "person@example.com" };

function makeNode(overrides: Record<string, unknown> = {}) {
  return {
    nodeId: "b1",
    nodeType: "browser-task",
    label: "Log in",
    goal: "Log in to the portal",
    allowedOrigins: "https://portal.example.com",
    inputs: [textInput, secretInput],
    ...overrides,
  } as Parameters<typeof runBrowserTask>[0]["node"];
}

function makeClient(overrides: {
  createBody?: (body: Record<string, unknown>) => void;
  waitForStatus?: string;
  waitForError?: string | null;
  browserItems?: Array<{ id: string; status?: string; agentSessionId?: string | null }>;
}) {
  const calls: { create: Array<Record<string, unknown>>; waitForCompletion: string[]; browserList: Array<Record<string, unknown>> } = {
    create: [],
    waitForCompletion: [],
    browserList: [],
  };
  const client: BrowserUseClientLike = {
    runs: {
      create: vi.fn(async (body: Record<string, unknown>) => {
        calls.create.push(body);
        overrides.createBody?.(body);
        return { id: "run-1", sessionId: "sess-1" };
      }),
      waitForCompletion: vi.fn(async (runId: string) => {
        calls.waitForCompletion.push(runId);
        return {
          id: runId,
          status: overrides.waitForStatus ?? "completed",
          result: overrides.waitForStatus === "completed" ? "Done!" : null,
          error: overrides.waitForError ?? null,
        };
      }),
    },
    browsers: {
      list: vi.fn(async (params: Record<string, unknown>) => {
        calls.browserList.push(params);
        return {
          items: overrides.browserItems ?? [
            { id: "browser-1", status: "active", agentSessionId: "sess-1", cdpUrl: "wss://cdp.example.test" },
          ],
        };
      }),
      stop: vi.fn(async () => ({})),
      get: vi.fn(async () => ({ recordingUrl: null, recordingAvailable: true })),
    },
    profiles: {
      create: vi.fn(async () => ({ id: "profile-new" })),
    },
  };
  return { client, calls };
}

const capture = vi.fn(async () => "data:image/jpeg;base64,abc");

describe("runBrowserTask", () => {
  it("maps goal + inputs into the task and secret bindings, never leaking plaintext", async () => {
    const { client, calls } = makeClient({});
    const outcome = await runBrowserTask({
      client,
      node: makeNode(),
      upstreamOutputs: {},
      resolvedSecrets: { "vault:secret_123": "super-secret-password" },
      profileId: "profile-1",
      captureScreenshot: capture,
    });

    expect(outcome.ok).toBe(true);
    const body = calls.create[0];
    expect(body.task).toContain("Goal: Log in to the portal");
    expect(body.task).toContain("Email: person@example.com");
    // The secret rides only in the bindings channel (agent never reads it) —
    // the prompt the LLM sees must not contain the plaintext.
    expect(body.task).not.toContain("super-secret-password");
    expect(body.browserSettings).toMatchObject({ profileId: "profile-1" });
    expect(body.secretBindings).toEqual([
      {
        alias: expect.any(String),
        source: { type: "inline", value: "super-secret-password" },
        allowedDomains: ["portal.example.com"],
      },
    ]);
    expect(outcome.artifacts.browserRunId).toBe("run-1");
    expect(outcome.artifacts.sessionId).toBe("sess-1");
  });

  it("starts a new session when none exists, then reuses it on the next node", async () => {
    // Node A: no prior agent session → create without sessionId.
    const a = makeClient({});
    const outcomeA = await runBrowserTask({
      client: a.client,
      node: makeNode(),
      upstreamOutputs: {},
      resolvedSecrets: { "vault:secret_123": "pw" },
      profileId: "profile-1",
      agentSessionId: null,
      captureScreenshot: capture,
    });
    expect(a.calls.create[0].sessionId).toBeUndefined();
    expect(outcomeA.agentSessionId).toBe("sess-1");

    // Node B: same run passes the stored agent session → follow-up run.
    const b = makeClient({});
    await runBrowserTask({
      client: b.client,
      node: makeNode({ nodeId: "b2", goal: "Use the still-logged-in portal" }),
      upstreamOutputs: {},
      resolvedSecrets: { "vault:secret_123": "pw" },
      profileId: "profile-1",
      agentSessionId: outcomeA.agentSessionId,
      captureScreenshot: capture,
    });
    expect(b.calls.create[0].sessionId).toBe("sess-1");
    // Profile stays pinned on follow-ups so logins persist.
    expect(b.calls.create[0].browserSettings).toMatchObject({ profileId: "profile-1" });
  });

  it("surfaces the agent error and keeps artifacts when the run fails", async () => {
    const { client, calls } = makeClient({ waitForStatus: "failed", waitForError: "captcha loop" });
    const outcome = await runBrowserTask({
      client,
      node: makeNode(),
      upstreamOutputs: {},
      resolvedSecrets: { "vault:secret_123": "pw" },
      profileId: "profile-1",
      captureScreenshot: capture,
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("captcha loop");
    expect(outcome.artifacts.browserRunId).toBe("run-1");
    expect(outcome.artifacts.lastScreenshotUrl).toBe("data:image/jpeg;base64,abc");
  });

  it("throws for an unresolvable secret instead of sending a prompt", async () => {
    const { client } = makeClient({});
    await expect(
      runBrowserTask({
        client,
        node: makeNode(),
        upstreamOutputs: {},
        resolvedSecrets: {},
        profileId: "profile-1",
        captureScreenshot: capture,
      }),
    ).rejects.toThrow(/could not be resolved/i);
  });
});
