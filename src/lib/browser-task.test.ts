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

  it("sends secret bindings only for the origins declared on the node", () => {
    const req = buildBrowserTaskRequest({
      node: {
        nodeId: "b1",
        nodeType: "browser-task",
        label: "Log in",
        goal: "Log in",
        allowedOrigins: "https://a.example.com/path, b.example.com",
        inputs: [
          { id: "pw", label: "Password", type: "secret", value: "vault:secret_1" },
          { id: "token", label: "Token", type: "secret", value: "vault:secret_2" },
        ],
      },
      upstreamOutputs: {},
      resolvedSecrets: { "vault:secret_1": "pw-1", "vault:secret_2": "tok-2" },
    });
    expect(req.allowedDomains).toEqual(["a.example.com", "b.example.com"]);
    expect(req.secretBindings).toHaveLength(2);
    for (const binding of req.secretBindings) {
      expect(binding.allowedDomains).toEqual(["a.example.com", "b.example.com"]);
      expect(binding.source).toEqual({ type: "inline", value: expect.any(String) });
    }
    // No undeclared origin sneaks in.
    expect(req.secretBindings.flatMap((b) => b.allowedDomains)).not.toContain("example.com");
  });
});
