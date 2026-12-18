import { describe, expect, it } from "vitest";
import { summarizeRun, summarizeStepEvent, type RunStepInput } from "./run-summary";

function makeStep(overrides: Partial<RunStepInput> = {}): RunStepInput {
  return {
    _id: "step-1",
    nodeId: "node-1",
    nodeType: "browser-task",
    label: "Browser Task",
    order: 1,
    status: "succeeded",
    logs: [],
    attempts: 1,
    startedAt: 1000,
    finishedAt: 2400,
    ...overrides,
  };
}

describe("summarizeStepEvent", () => {
  it("formats browser-task success without internal IDs or raw JSON", () => {
    const event = summarizeStepEvent(
      makeStep({
        nodeType: "browser-task",
        output: {
          status: "completed",
          result: "Submitted the expense form for $420.00",
          error: null,
          browserRunId: "br_123",
          sessionId: "sess_456",
          profileId: "prof_789",
        },
      }),
    );

    expect(event.outcome).toBe("succeeded");
    expect(event.summary).toBe("Submitted the expense form for $420.00");
    expect(event.summary).not.toContain("br_123");
    expect(event.summary).not.toContain("{");
    expect(event.durationText).toBe("1.4s");
  });

  it("formats failed step with plain-English error detail", () => {
    const event = summarizeStepEvent(
      makeStep({
        status: "failed",
        error: "Login button was not visible on portal.acme.com",
        output: { status: "failed", browserRunId: "br_999" },
      }),
    );

    expect(event.outcome).toBe("failed");
    expect(event.statusLabel).toBe("Failed");
    expect(event.summary).toBe("");
    expect(event.errorDetail).toBe("Login button was not visible on portal.acme.com");
  });

  it("preserves long summary text without permanently truncating it", () => {
    const longText = "A".repeat(320);
    const event = summarizeStepEvent(
      makeStep({
        nodeType: "browser-task",
        output: { status: "completed", result: longText },
      }),
    );
    expect(event.summary).toBe(longText);
  });

  it("formats condition, process-file, llm-step, and output nodes without JSON braces", () => {
    const condition = summarizeStepEvent(
      makeStep({
        nodeType: "condition",
        output: { branch: "true", reason: "Invoice total exceeds $500", model: "gpt-4o" },
      }),
    );
    expect(condition.summary).toBe("Chose True branch — Invoice total exceeds $500");

    const processFile = summarizeStepEvent(
      makeStep({
        nodeType: "process-file",
        output: { file: { name: "summary.xlsx", size: 2048 }, summary: "Added 14 rows" },
      }),
    );
    expect(processFile.summary).toBe("Created summary.xlsx — Added 14 rows");

    const llm = summarizeStepEvent(
      makeStep({
        nodeType: "llm-step",
        output: { result: '{"vendor":"Acme Corp","total":"$120"}', model: "gpt-4o" },
      }),
    );
    expect(llm.summary).toBe("vendor: Acme Corp · total: $120");
    expect(llm.summary).not.toContain("{");

    const output = summarizeStepEvent(
      makeStep({
        nodeType: "output",
        output: { result: { "trigger-1": { triggered: true }, "browser-1": { ok: true } } },
      }),
    );
    expect(output.summary).toBe("");
  });
});

describe("summarizeRun", () => {
  it("builds a succeeded run summary", () => {
    const summary = summarizeRun(
      [
        makeStep({ _id: "1", order: 0, nodeType: "trigger", label: "Trigger", startedAt: 1000, finishedAt: 1050 }),
        makeStep({ _id: "2", order: 1, nodeType: "output", label: "Output", startedAt: 1050, finishedAt: 3000 }),
      ],
      "succeeded",
    );

    expect(summary.outcome).toBe("succeeded");
    expect(summary.headline).toBe("Run succeeded");
    expect(summary.subtitle).toBe("2 of 2 steps completed · 2.0s");
    expect(summary.failureReason).toBeNull();
    expect(summary.events).toHaveLength(2);
  });

  it("builds a failed run summary surfacing the failing step", () => {
    const summary = summarizeRun(
      [
        makeStep({ _id: "1", order: 0, nodeType: "trigger", label: "Start", startedAt: 1000, finishedAt: 1100 }),
        makeStep({
          _id: "2",
          order: 1,
          nodeType: "browser-task",
          label: "Submit Portal Form",
          status: "failed",
          error: "Timed out waiting for confirmation",
          startedAt: 1100,
          finishedAt: 5100,
        }),
      ],
      "failed",
    );

    expect(summary.outcome).toBe("failed");
    expect(summary.headline).toBe("Run failed");
    expect(summary.subtitle).toBe("Stopped at Submit Portal Form · 1 step completed · 4.1s");
    expect(summary.failureReason).toBe("Timed out waiting for confirmation");
  });
});
