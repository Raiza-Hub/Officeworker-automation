import { isVaultRef } from "./vault-ref";

export type BrowserTaskNodeInput = {
  id: string;
  label: string;
  type: string;
  value: string;
};

export type BrowserTaskNodePlan = {
  nodeId: string;
  nodeType: "browser-task";
  label: string;
  goal: string;
  allowedOrigins: string;
  inputs: BrowserTaskNodeInput[];
};

export type BrowserSecretBinding = {
  alias: string;
  source: { type: "inline"; value: string };
  allowedDomains: string[];
};

export type BrowserTaskRequest = {
  task: string;
  secretBindings: BrowserSecretBinding[];
  allowedDomains: string[];
};

export function parseAllowedOrigins(raw: string): string[] {
  const parts = raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  // Normalize: strip scheme and paths, keep hostname-like tokens.
  const hosts = parts.map((entry) => {
    try {
      const url = entry.includes("://") ? new URL(entry) : new URL(`https://${entry}`);
      return url.hostname;
    } catch {
      return entry.replace(/^https?:\/\//, "").split("/")[0]?.trim() ?? entry;
    }
  });
  return Array.from(new Set(hosts.filter(Boolean)));
}

export function secretAliasForInput(input: BrowserTaskNodeInput): string {
  const base = (input.label || input.id)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const suffix = input.id.replace(/[^a-z0-9]/gi, "").slice(-6).toLowerCase() || "secret";
  return `${base || "secret"}_${suffix}`;
}

export function buildBrowserTaskPrompt(args: {
  goal: string;
  inputs: BrowserTaskNodeInput[];
  secretAliases: Record<string, string>;
  upstreamOutputs: Record<string, unknown>;
}): string {
  const lines: string[] = [];
  lines.push(`Goal: ${args.goal}`);
  lines.push("");
  lines.push("Inputs:");
  if (args.inputs.length === 0) {
    lines.push("- (none)");
  } else {
    for (const input of args.inputs) {
      const label = input.label || input.id;
      if (input.type === "secret") {
        const alias = args.secretAliases[input.id];
        if (alias) {
          lines.push(`- ${label}: use secret binding \"${alias}\" (value is bound securely; never ask for it)`);
        } else {
          lines.push(`- ${label}: (secret not configured)`);
        }
      } else {
        lines.push(`- ${label}: ${input.value}`);
      }
    }
  }
  const upstreamEntries = Object.entries(args.upstreamOutputs ?? {});
  if (upstreamEntries.length > 0) {
    lines.push("");
    lines.push("Upstream step outputs (JSON):");
    for (const [nodeId, value] of upstreamEntries) {
      lines.push(`- ${nodeId}: ${JSON.stringify(value)}`);
    }
  }
  lines.push("");
  lines.push("Complete the goal using the provided inputs. Do not expose secret values in your response.");
  return lines.join("\n");
}

export function buildBrowserTaskRequest(args: {
  node: BrowserTaskNodePlan;
  upstreamOutputs: Record<string, unknown>;
  resolvedSecrets: Record<string, string>;
}): BrowserTaskRequest {
  const allowedDomains = parseAllowedOrigins(args.node.allowedOrigins);
  const secretAliases: Record<string, string> = {};
  const secretBindings: BrowserSecretBinding[] = [];

  for (const input of args.node.inputs) {
    if (input.type !== "secret") continue;
    const ref = input.value;
    if (!isVaultRef(ref)) continue;
    const plaintext = args.resolvedSecrets[ref];
    if (typeof plaintext !== "string") {
      throw new Error(`Secret value for "${input.label || input.id}" could not be resolved`);
    }
    const alias = secretAliasForInput(input);
    secretAliases[input.id] = alias;
    secretBindings.push({
      alias,
      source: { type: "inline", value: plaintext },
      allowedDomains,
    });
  }

  return {
    task: buildBrowserTaskPrompt({
      goal: args.node.goal,
      inputs: args.node.inputs,
      secretAliases,
      upstreamOutputs: args.upstreamOutputs,
    }),
    secretBindings,
    allowedDomains,
  };
}
