// Real Browser Use Cloud integration run for ticket #7.
// Exercises the production runBrowserTask path with two browser tasks that
// share one profile + agent session: node A logs into a public demo site
// using a secret binding; node B verifies the login persists without
// re-authenticating. Writes a JSON report + screenshots under docs/integration/.
//
// Usage: BROWSER_USE_API_KEY=... BROWSER_USE_MODEL=bu-4.0-mini pnpm exec tsx scripts/browser-use-integration.ts
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BrowserUse } from "browser-use-sdk/v4";
import { runBrowserTask, finalizeBrowserRecording, type BrowserUseClientLike } from "../src/lib/browser-task-runner";
import { captureCdpScreenshot } from "../src/lib/cdp-screenshot";

const apiKey = process.env.BROWSER_USE_API_KEY;
if (!apiKey) throw new Error("BROWSER_USE_API_KEY is required");
const model = process.env.BROWSER_USE_MODEL || "bu-4.0-mini";
const outDir = path.join(__dirname, "..", "docs", "integration");
mkdirSync(outDir, { recursive: true });

const client = new BrowserUse({ apiKey }) as unknown as BrowserUseClientLike;

async function saveScreenshot(name: string, dataUrl: string | null | undefined) {
  if (!dataUrl) return null;
  const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, "");
  const file = path.join(outDir, name);
  writeFileSync(file, Buffer.from(base64, "base64"));
  return path.relative(path.join(__dirname, ".."), file);
}

async function main() {
  const stamp = new Date().toISOString();
  const profile = await client.profiles.create({ name: `officeworker-integration-${Date.now()}` });
  const profileId = String(profile.id);
  console.log(`profile: ${profileId}`);

  // Node A: log in on a public demo site. The password travels ONLY through
  // the secret binding (alias referenced in the prompt, value inline-bound).
  const nodeA = {
    nodeId: "A",
    nodeType: "browser-task" as const,
    label: "Log in",
    goal:
      "Go to https://the-internet.herokuapp.com/login. Fill the username field with 'tomsmith'. " +
      "Fill the password field using the provided secret binding. Submit the login form " +
      "and confirm you land on the secure area page (flash message 'You logged into a secure area!').",
    allowedOrigins: "the-internet.herokuapp.com",
    inputs: [{ id: "pw", label: "Password", type: "secret", value: "vault:integration" }],
  };
  const a = await runBrowserTask({
    client,
    node: nodeA,
    upstreamOutputs: {},
    resolvedSecrets: { "vault:integration": "SuperSecretPassword!" },
    profileId,
    model,
    timeoutMs: 8 * 60 * 1000,
    captureScreenshot: captureCdpScreenshot,
  });
  console.log(`node A: ok=${a.ok} status=${String((a.output as { status?: string }).status)} result=${String((a.output as { result?: string }).result)?.slice(0, 120)}`);
  const shotA = await saveScreenshot("nodeA-last-screenshot.png", a.artifacts.lastScreenshotUrl ?? undefined);

  // Node B: follow-up run in the SAME session — must still be logged in.
  const nodeB = {
    nodeId: "B",
    nodeType: "browser-task" as const,
    label: "Verify session persisted",
    goal:
      "Navigate to https://the-internet.herokuapp.com/secure. WITHOUT logging in again, verify the " +
      "secure area is still accessible (logout button visible, no redirect back to /login). Report " +
      "exactly 'LOGIN_PERSISTED' if the secure area is reachable, otherwise 'LOGIN_LOST'.",
    allowedOrigins: "the-internet.herokuapp.com",
    inputs: [],
  };
  const b = await runBrowserTask({
    client,
    node: nodeB,
    upstreamOutputs: { A: a.output },
    resolvedSecrets: {},
    profileId,
    agentSessionId: a.agentSessionId,
    model,
    timeoutMs: 8 * 60 * 1000,
    captureScreenshot: captureCdpScreenshot,
  });
  console.log(`node B: ok=${b.ok} status=${String((b.output as { status?: string }).status)} result=${String((b.output as { result?: string }).result)?.slice(0, 160)}`);
  const shotB = await saveScreenshot("nodeB-last-screenshot.png", b.artifacts.lastScreenshotUrl ?? undefined);

  const rec = await finalizeBrowserRecording({ client, agentSessionId: a.agentSessionId, pollAttempts: 20 });
  console.log(`recording: ${rec.recordingUrl ?? "(unavailable)"} browserSessionId=${rec.browserSessionId}`);

  const loginPersisted = b.ok && String((b.output as { result?: string }).result ?? "").includes("LOGIN_PERSISTED");
  const report = {
    ranAt: stamp,
    model,
    profileId,
    agentSessionId: a.agentSessionId,
    nodeA: { ok: a.ok, output: a.output, artifacts: { ...a.artifacts, lastScreenshotUrl: shotA } },
    nodeB: { ok: b.ok, output: b.output, artifacts: { ...b.artifacts, lastScreenshotUrl: shotB } },
    sameAgentSessionReused: b.artifacts.sessionId === a.artifacts.sessionId,
    recordingUrl: rec.recordingUrl,
    loginPersisted,
  };
  writeFileSync(path.join(outDir, "run-report.json"), JSON.stringify(report, null, 2));
  console.log(`loginPersisted=${loginPersisted}`);
  if (!loginPersisted) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
