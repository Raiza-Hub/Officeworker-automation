import { describe, expect, it } from "vitest";
import { buildBrowserTaskRequest, parseAllowedOrigins } from "./browser-task";

describe("parseAllowedOrigins", () => {
  it("splits, trims, normalizes urls to hostnames, and de-dupes", () => {
    expect(parseAllowedOrigins("https://example.com/path, https://sub.example.com\nexample.com")).toEqual([
      "example.com",
      "sub.example.com",
    ]);
  });
});

describe("buildBrowserTaskRequest", () => {
  it("maps goal and non-secret inputs into task prompt without leaking secret values", () => {
    const req = buildBrowserTaskRequest({
      node: {
        nodeId: "b1",
        nodeType: "browser-task",
        label: "Log in",
        goal: "Log in to the portal",
        allowedOrigins: "https://portal.example.com",
        inputs: [
          { id: "email", label: "Email", type: "text", value: "person@example.com" },
          { id: "pw", label: "Password", type: "secret", value: "vault:secret_123" },
        ],
      },
      upstreamOutputs: { t1: { triggered: true } },
      resolvedSecrets: { "vault:secret_123": "super-secret-password" },
    });

    expect(req.task).toContain("Goal: Log in to the portal");
    expect(req.task).toContain("Email: person@example.com");
    expect(req.task).toContain('use secret binding "password_pw"');
    expect(req.task).not.toContain("super-secret-password");
    expect(req.task).not.toContain("vault:secret_123");
    expect(req.allowedDomains).toEqual(["portal.example.com"]);
    expect(req.secretBindings).toEqual([
      {
        alias: "password_pw",
        source: { type: "inline", value: "super-secret-password" },
        allowedDomains: ["portal.example.com"],
      },
    ]);
  });

  it("throws when a secret ref cannot be resolved", () => {
    expect(() =>
      buildBrowserTaskRequest({
        node: {
          nodeId: "b1",
          nodeType: "browser-task",
          label: "Log in",
          goal: "Log in",
          allowedOrigins: "example.com",
          inputs: [{ id: "pw", label: "Password", type: "secret", value: "vault:missing" }],
        },
        upstreamOutputs: {},
        resolvedSecrets: {},
      }),
    ).toThrow(/could not be resolved/i);
  });

  it("omits unresolved non-vault secret values", () => {
    const req = buildBrowserTaskRequest({
      node: {
        nodeId: "b1",
        nodeType: "browser-task",
        label: "Step",
        goal: "Do thing",
        allowedOrigins: "",
        inputs: [{ id: "pw", label: "Password", type: "secret", value: "" }],
      },
      upstreamOutputs: {},
      resolvedSecrets: {},
    });
    expect(req.secretBindings).toEqual([]);
    expect(req.task).toContain("(secret not configured)");
    expect(req.task).not.toContain("vault:");
  });
});
