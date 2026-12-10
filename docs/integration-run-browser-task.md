# Ticket #7 — Real Browser Use Cloud integration run

Recorded real integration run for **07: Browser Task execution (Browser Use Cloud) with session reuse and artifacts**, executed on 2026-12-10 against the production `runBrowserTask` code path (`src/lib/browser-task-runner.ts`) with the real `browser-use-sdk` v4 client.

## Scenario (two-node login persistence test)

- **Node A — "Log in"**: goal logs into the public demo site `https://the-internet.herokuapp.com/login` (username `tomsmith`, a public Selenium demo account). The password travels **only** through a Browser Use secret binding: the adapter auto-derives the alias from the input (`password_pw`) and the task prompt references that alias, while the value is sent in `secretBindings[].source` (inline) restricted to `allowedDomains: ["the-internet.herokuapp.com"]`. The plaintext never appears in the task prompt.
- **Node B — "Verify session persisted"**: a follow-up run in the **same agent session** (`agentSessionId` passed to `runs.create`), instructed to reach `https://the-internet.herokuapp.com/secure` **without logging in again** and report `LOGIN_PERSISTED` or `LOGIN_LOST`.

Both nodes share one browser profile (created per run) and one agent session with `keepAlive`, so the browser and its cookies persist between nodes.

## Result

| Check | Value |
| --- | --- |
| Ran at | 2026-12-10T16:14:29.991Z (see `run-report.json`) |
| Model | `bu-4.0-mini` (BU 4.0 Mini, per ticket) |
| Profile id | `91575865-b916-45ed-b716-665a32c401ee` |
| Agent session id | `19005106-286b-4710-acd9-885d2d2462ff` |
| Same agent session reused by node B | `true` (`runs.create` for node B sent `sessionId=19005106-…`) |
| Node A | `ok=true`, status `completed` — logged in, landed on `/secure` with flash “You logged into a secure area!” |
| Node B | `ok=true`, status `completed` — reported **`LOGIN_PERSISTED`** (no re-login) |
| `loginPersisted` | `true` |
| Recording | mp4 captured (recording enabled via `browserSettings.record: true`, URL fetched after browser stop; presigned S3 link in `run-report.json`, expires after 1 h) |
| Screenshots | `nodeA-last-screenshot.png` (secure area + flash message after login), `nodeB-last-screenshot.png` (secure area still accessible as `tomsmith`, no login flash — login persisted) |

Screenshots were captured per Browser Task over CDP (`Page.captureScreenshot` after attaching to the browsed page target) before the browser is stopped; the recording is fetched in run finalize after `browsers.stop`, which triggers the asynchronous upload. Because all Browser Task nodes in a run deliberately share one browser session (login persistence), the mp4 recording is per run/session and covers every browser task in it — each step's run-panel entry links to the same recording — while screenshots are per task.

## Screenshot storage and access control

Screenshots are uploaded to the R2 bucket under owner-scoped keys (`u/<ownerSubject>/w/<workflowId>/n/<nodeId>/...`) by the browser task action; only the object key is persisted on the run step (never inline bytes). Serving goes through `api.runScreenshots.getScreenshotUrl`, which checks the caller's identity against the run's owner and returns a short-lived presigned GET (1 h) — non-owners get `null`, and the bucket key layout keeps objects isolated per owner even before any presigning.

## How to reproduce

```bash
BROWSER_USE_API_KEY=<key> BROWSER_USE_MODEL=bu-4.0-mini \
  pnpm dlx tsx scripts/browser-use-integration.ts
```

The script writes `run-report.json` and the two node screenshots into this directory and exits non-zero if login did not persist.

## Automated coverage

Unit/integration tests with a mocked Browser Use client cover the adapter mapping (goal + inputs → task prompt, secret bindings, allowed domains), session reuse across two nodes (first `runs.create` without `sessionId`, second with it), and failure surfacing with artifacts — see `src/lib/browser-task-runner.test.ts` and `convex/browserTask.test.ts`.
