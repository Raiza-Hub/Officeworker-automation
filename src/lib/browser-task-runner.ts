import { buildBrowserTaskRequest, type BrowserTaskNodeInput, type BrowserTaskNodePlan } from "./browser-task";

// Minimal structural types for the parts of the Browser Use v4 client this
// runner needs. Keeping the runner client-injected makes profile/session
// reuse testable with a mocked client (ticket #7) without pulling the real
// SDK (which needs node builtins) into unit tests. The runner is pure logic:
// node-only pieces (CDP capture) are injected by callers.
export interface BrowserUseRunsClientLike {
  create(body: Record<string, unknown>): Promise<{ id: string; sessionId: string }>;
  waitForCompletion(
    runId: string,
    options?: { timeout?: number; interval?: number },
  ): Promise<{ id: string; status: string; result: string | null; error: string | null }>;
}

export interface BrowserUseBrowserItemLike {
  id: string;
  status?: string;
  agentSessionId?: string | null;
  cdpUrl?: string | null;
}

export interface BrowserUseBrowsersClientLike {
  list(params?: { agentSessionId?: string | null }): Promise<{ items: BrowserUseBrowserItemLike[] }>;
  stop(sessionId: string): Promise<unknown>;
  get(sessionId: string): Promise<{ recordingUrl?: string | null; recordingAvailable?: boolean }>;
}

export interface BrowserUseProfilesClientLike {
  create(body: { name?: string | null }): Promise<{ id: string }>;
}

export interface BrowserUseClientLike {
  runs: BrowserUseRunsClientLike;
  browsers: BrowserUseBrowsersClientLike;
  profiles: BrowserUseProfilesClientLike;
}

export type BrowserTaskArtifacts = {
  browserRunId: string;
  sessionId: string;
  profileId: string;
  recordingUrl?: string | null;
  lastScreenshotUrl?: string | null;
};

export type BrowserTaskOutcome = {
  ok: boolean;
  output: Record<string, unknown>;
  log: string;
  error?: string;
  artifacts: BrowserTaskArtifacts;
  /** Agent session to persist on the run so follow-up nodes reuse it. */
  agentSessionId: string;
};

const DEFAULT_KEEP_ALIVE_SECONDS = 300;
const DEFAULT_MAX_COST_USD = 5;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

async function findBrowserSession(
  client: BrowserUseClientLike,
  agentSessionId: string,
): Promise<BrowserUseBrowserItemLike | null> {
  try {
    const { items } = await client.browsers.list({ agentSessionId });
    return items.find((b) => b.status === "active") ?? items[0] ?? null;
  } catch {
    return null;
  }
}

// The browsers-by-agent-session index can lag just behind runs.create for a
// brand-new session, so retry briefly before giving up on a screenshot.
async function findBrowserSessionWithRetry(
  client: BrowserUseClientLike,
  agentSessionId: string,
  attempts: number,
  sleep: (ms: number) => Promise<void>,
): Promise<BrowserUseBrowserItemLike | null> {
  for (let i = 0; i < attempts; i++) {
    const found = await findBrowserSession(client, agentSessionId);
    if (found) return found;
    if (i < attempts - 1) await sleep(2000);
  }
  return null;
}

export async function runBrowserTask(args: {
  client: BrowserUseClientLike;
  node: BrowserTaskNodePlan;
  upstreamOutputs: Record<string, unknown>;
  resolvedSecrets: Record<string, string>;
  profileId: string;
  /** Agent session from a previous browser task in this run, if any. */
  agentSessionId?: string | null;
  keepAliveSeconds?: number;
  model?: string;
  maxCostUsd?: number;
  timeoutMs?: number;
  /** Captures a screenshot of the browser at the given CDP url. */
  captureScreenshot: (cdpUrl: string) => Promise<string | null>;
}): Promise<BrowserTaskOutcome> {
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const captureOnce = async (session: BrowserUseBrowserItemLike | null) => {
    if (!session?.cdpUrl) return null;
    try {
      return await args.captureScreenshot(session.cdpUrl);
    } catch {
      return null;
    }
  };

  const taskRequest = buildBrowserTaskRequest({
    node: args.node,
    upstreamOutputs: args.upstreamOutputs,
    resolvedSecrets: args.resolvedSecrets,
  });

  // Session reuse: a follow-up run (agentSessionId set) keeps the same live
  // browser, so a login in node A is still valid in node B. The profile pins
  // cookies across browsers; keepAlive keeps the browser open between nodes.
  const created = await args.client.runs.create({
    task: taskRequest.task,
    ...(args.agentSessionId ? { sessionId: args.agentSessionId } : {}),
    ...(args.model ? { model: args.model } : {}),
    browserSettings: {
      profileId: args.profileId,
      record: true,
    },
    secretBindings: taskRequest.secretBindings,
    keepAlive: args.keepAliveSeconds ?? DEFAULT_KEEP_ALIVE_SECONDS,
    maxCostUsd: args.maxCostUsd ?? DEFAULT_MAX_COST_USD,
  });
  const agentSessionId = created.sessionId;

  let lastScreenshotUrl: string | null = null;
  const browserSession = await findBrowserSessionWithRetry(args.client, agentSessionId, 4, sleep);
  lastScreenshotUrl = await captureOnce(browserSession);

  const finished = await args.client.runs.waitForCompletion(created.id, {
    timeout: args.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });

  // Final screenshot after the agent settles (before finalize stops the
  // browser). Brand-new sessions can lag in the browsers index; retry briefly.
  const finalSession = browserSession ?? (await findBrowserSessionWithRetry(args.client, agentSessionId, 2, sleep));
  const finalShot = await captureOnce(finalSession);
  if (finalShot) lastScreenshotUrl = finalShot;

  const artifacts: BrowserTaskArtifacts = {
    browserRunId: finished.id,
    sessionId: agentSessionId,
    profileId: args.profileId,
    lastScreenshotUrl,
    recordingUrl: null, // filled by finalize once the browser stops (upload is async)
  };

  if (finished.status === "completed") {
    return {
      ok: true,
      output: {
        status: finished.status,
        result: finished.result ?? null,
        error: finished.error ?? null,
        browserRunId: finished.id,
        sessionId: agentSessionId,
        profileId: args.profileId,
      },
      log: `Browser task completed (run ${finished.id}).`,
      artifacts,
      agentSessionId,
    };
  }

  const errMsg = finished.error || `Browser task ${finished.status}`;
  return {
    ok: false,
    output: {
      status: finished.status,
      result: finished.result ?? null,
      error: errMsg,
      browserRunId: finished.id,
      sessionId: agentSessionId,
      profileId: args.profileId,
    },
    log: `Browser task failed: ${errMsg}`,
    error: errMsg,
    artifacts,
    agentSessionId,
  };
}

// Run-finalize: stop the run's browser (refunds idle time, triggers the
// recording upload), poll for the recording URL, and return it for the UI.
export async function finalizeBrowserRecording(args: {
  client: BrowserUseClientLike;
  agentSessionId: string;
  pollAttempts?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ recordingUrl: string | null; browserSessionId: string | null }> {
  const sleep = args.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const browserSession = await findBrowserSession(args.client, args.agentSessionId);
  const browserSessionId = browserSession?.id ?? null;
  if (!browserSessionId) return { recordingUrl: null, browserSessionId: null };
  try {
    await args.client.browsers.stop(browserSessionId);
  } catch { /* already stopped */ }
  const attempts = args.pollAttempts ?? 10;
  const interval = args.pollIntervalMs ?? 1500;
  for (let i = 0; i < attempts; i++) {
    await sleep(interval);
    try {
      const got = await args.client.browsers.get(browserSessionId);
      if (got.recordingUrl) return { recordingUrl: got.recordingUrl, browserSessionId };
      if (got.recordingAvailable === false) return { recordingUrl: null, browserSessionId };
    } catch { /* retry */ }
  }
  return { recordingUrl: null, browserSessionId };
}
