import { describe, expect, it } from "vitest";
import { createDefaultNodeData } from "./workflow-graph";
import { validateWorkflowForRun } from "./run-validation";

function graph(nodes: any[], edges: any[] = []) {
  return { nodes, edges } as any;
}

describe("validateWorkflowForRun", () => {
  it("blocks a browser task that has a secret input but no allowed origin", () => {
    const issues = validateWorkflowForRun(
      graph([
        { id: "t1", type: "trigger", position: { x: 0, y: 0 }, data: { ...createDefaultNodeData("trigger"), triggerKind: "manual" } },
        {
          id: "b1",
          type: "browser-task",
          position: { x: 0, y: 0 },
          data: {
            ...createDefaultNodeData("browser-task"),
            label: "Log in",
            allowedOrigins: "",
            inputs: [{ id: "pw", label: "Password", type: "secret", value: "vault:abc" }],
          },
        },
      ]),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].nodeId).toBe("b1");
    expect(issues[0].message).toMatch(/allowed origin/i);
    expect(issues[0].message).toMatch(/Log in/);
  });

  it("passes when the secret-bearing browser task declares an allowed origin", () => {
    const issues = validateWorkflowForRun(
      graph([
        {
          id: "b1",
          type: "browser-task",
          position: { x: 0, y: 0 },
          data: {
            ...createDefaultNodeData("browser-task"),
            allowedOrigins: "https://portal.example.com",
            inputs: [{ id: "pw", label: "Password", type: "secret", value: "vault:abc" }],
          },
        },
      ]),
    );
    expect(issues).toEqual([]);
  });

  it("passes when there is no secret input (origin not required)", () => {
    const issues = validateWorkflowForRun(
      graph([
        {
          id: "b1",
          type: "browser-task",
          position: { x: 0, y: 0 },
          data: {
            ...createDefaultNodeData("browser-task"),
            allowedOrigins: "",
            inputs: [{ id: "url", label: "URL", type: "text", value: "https://example.com" }],
          },
        },
      ]),
    );
    expect(issues).toEqual([]);
  });

  it("treats an unparseable allowed origin as missing when secrets are present", () => {
    const issues = validateWorkflowForRun(
      graph([
        {
          id: "b1",
          type: "browser-task",
          position: { x: 0, y: 0 },
          data: {
            ...createDefaultNodeData("browser-task"),
            label: "Log in",
            allowedOrigins: ",,,",
            inputs: [{ id: "pw", label: "Password", type: "secret", value: "vault:abc" }],
          },
        },
      ]),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/allowed origin/i);
  });
});
