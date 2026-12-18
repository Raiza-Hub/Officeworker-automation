import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  type UIMessage,
} from "ai";
import { isAuthenticated } from "@/lib/auth-server";
import {
  applyGraphPatch,
  buildGenerationMessages,
  buildPatchMessages,
  describePatch,
  ensureChatAttachmentsHaveFileNodes,
  extractPartialGraph,
  parseModelGraph,
  parseModelPatch,
  type AttachmentRef,
} from "@/lib/workflow-ai";
import { workflowGraphSchema, type WorkflowGraph } from "@/lib/workflow-graph";
import { layoutPatchNodes, layoutWorkflowGraph } from "@/lib/workflow-layout";

export const maxDuration = 120;

type ChatBody = {
  messages?: UIMessage[];
  graph?: WorkflowGraph;
  attachments?: AttachmentRef[];
};


function lastUserText(messages: UIMessage[] | undefined): string {
  if (!messages) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const text = m.parts
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  return "";
}

function normalizeGraph(input: unknown): WorkflowGraph | null {
  const parsed = workflowGraphSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

async function readZaiStream(
  promptMessages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  onDelta: (delta: string, full: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  // Use direct fetch for reliable SSE parsing of Z.ai response.
  const apiKey = process.env.ZAI_API_KEY?.trim();
  if (!apiKey) throw new Error("ZAI_API_KEY is not configured");
  const baseURL = (process.env.ZAI_BASE_URL?.trim() || "https://api.z.ai/api/coding/paas/v4").replace(/\/+$/, "");
  const model = process.env.ZAI_MODEL?.trim() || "glm-5.3-flash";
  const res = await fetch(`${baseURL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages: promptMessages, stream: true, temperature: 0.2 }),
    signal,
  });
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new Error(`Model request failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let json: any;
      try { json = JSON.parse(data); } catch { continue; }
      const delta = json?.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta) {
        full += delta;
        onDelta(delta, full);
      }
    }
  }
  return full;
}

export async function POST(req: Request) {
  if (!(await isAuthenticated())) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: ChatBody;
  try {
    body = (await req.json()) as ChatBody;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const message = lastUserText(body.messages);
  if (!message) return Response.json({ error: "Message is required" }, { status: 400 });
  const currentGraph = normalizeGraph(body.graph);
  const attachments = Array.isArray(body.attachments) ? body.attachments.filter((a) => a && typeof a.key === "string" && typeof a.name === "string") : [];
  const isPatch = !!currentGraph && currentGraph.nodes.length > 0;

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      const textId = `text-${Date.now()}`;
      let startedText = false;
      const writeText = (text: string, opts: { isError?: boolean } = {}) => {
        if (!startedText) {
          writer.write({ type: "text-start", id: textId });
          startedText = true;
        }
        writer.write({ type: "text-delta", id: textId, delta: text });
        writer.write({ type: "text-end", id: textId });
        // Non-transient marker: lets the client skip persisting error replies
        // so a failed attempt never overwrites the previous good answer.
        if (opts.isError) {
          writer.write({ type: "data-error", data: { message: text } });
        }
      };

      let lastPreviewCount = -1;
      const promptMessages = isPatch
        ? buildPatchMessages(message, currentGraph!, attachments)
        : buildGenerationMessages(message, attachments);

      let full = "";
      try {
        full = await readZaiStream(promptMessages, (_delta, acc) => {
          // Progressive graph preview for generation only.
          if (isPatch) return;
          const partial = extractPartialGraph(acc);
          if (partial.nodes.length === 0 && partial.edges.length === 0) return;
          if (partial.nodes.length === lastPreviewCount) return;
          lastPreviewCount = partial.nodes.length;
          const preview = layoutWorkflowGraph(partial);
          writer.write({
            type: "data-graph-preview" as const,
            data: preview,
            transient: true,
          } as any);
        }, req.signal);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Model request failed";
        writeText(`Sorry, I couldn't generate that workflow: ${msg}`, { isError: true });
        return;
      }

      if (isPatch) {
        const parsed = parseModelPatch(full);
        if (!parsed.ok) {
          writeText(`I couldn't apply that change: ${parsed.error}`, { isError: true });
          return;
        }
        const applied = applyGraphPatch(currentGraph!, parsed.patch);
        if (!applied.ok) {
          writeText(`I couldn't apply that change: ${applied.error}`, { isError: true });
          return;
        }
        const graph = layoutPatchNodes(
          currentGraph!,
          ensureChatAttachmentsHaveFileNodes(applied.graph, attachments),
        );
        const explanation = parsed.explanation || describePatch(currentGraph!, parsed.patch);
        writeText(explanation);
        writer.write({ type: "data-patch" as const, data: { graph, explanation } } as any);
        return;
      }

      const parsed = parseModelGraph(full);
      if (!parsed.ok) {
        // Never apply invalid output: no final preview flush, error reply only
        // (canvas keeps its previous state, user sees the retry/error message).
        writeText(`I couldn't turn that into a valid workflow: ${parsed.error}. Try rephrasing with the key steps and systems.`, { isError: true });
        return;
      }

      const graph = layoutWorkflowGraph(
        ensureChatAttachmentsHaveFileNodes(parsed.graph, attachments),
      );
      writeText(parsed.explanation);
      writer.write({
        type: "data-graph" as const,
        data: { graph, explanation: parsed.explanation, ...(parsed.title ? { title: parsed.title } : {}) },
      } as any);
    },
  });

  return createUIMessageStreamResponse({ stream });
}
