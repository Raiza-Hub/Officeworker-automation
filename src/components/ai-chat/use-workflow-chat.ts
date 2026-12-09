"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { WorkflowGraph } from "@/lib/workflow-graph";
import { MAX_FILE_BYTES } from "@/lib/file-caps";

export type ChatAttachment = { key: string; name: string; mediaType: string; size: number };

type GraphPayload = { graph: WorkflowGraph; explanation?: string };

// Single dedupe key so previews (onData) and final graph parts (onFinish /
// messages effect) never double-apply or skip each other's dedupe.
function graphKey(type: string, graph: WorkflowGraph): string {
  return `${type}:${graph.nodes.map((n) => n.id).join(",")}:${graph.edges.map((e) => e.id).join(",")}`;
}

export function useWorkflowChat({
  workflowId,
  getGraph,
  onApplyGraph,
}: {
  workflowId: Id<"workflows">;
  getGraph: () => WorkflowGraph;
  onApplyGraph: (graph: WorkflowGraph) => void;
}) {
  const stored = useQuery(api.workflowChat.listForWorkflow, { workflowId });
  const addMessage = useMutation(api.workflowChat.addMessage);
  const replaceLatestAssistant = useMutation(api.workflowChat.replaceLatestAssistant);
  return useWorkflowChatInner({ workflowId, getGraph, onApplyGraph, stored, addMessage, replaceLatestAssistant });
}

// Split to avoid conditional hook issues; actual hook below.
function useWorkflowChatInner({
  workflowId,
  getGraph,
  onApplyGraph,
  stored,
  addMessage,
  replaceLatestAssistant,
}: {
  workflowId: Id<"workflows">;
  getGraph: () => WorkflowGraph;
  onApplyGraph: (graph: WorkflowGraph) => void;
  stored: Array<{ _id: string; role: "user" | "assistant"; text: string; attachments?: ChatAttachment[]; createdAt: number }> | undefined;
  addMessage: (args: { workflowId: Id<"workflows">; role: "user" | "assistant"; text: string; attachments?: ChatAttachment[] }) => Promise<unknown>;
  replaceLatestAssistant: (args: { workflowId: Id<"workflows">; text: string }) => Promise<unknown>;
}) {
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const createUpload = useAction((api as any)["chatFiles"]["createUpload"]);
  const seededRef = useRef(false);
  const lastAppliedRef = useRef<string>("");
  // Scoped replacement: only Try again (regenerate) may overwrite the previous
  // assistant row in Convex; normal sends always append.
  const regeneratingRef = useRef(false);

  const applyGraph = (type: string, graph: WorkflowGraph | undefined | null) => {
    if (!graph || !Array.isArray((graph as any).nodes)) return;
    const key = graphKey(type, graph);
    if (lastAppliedRef.current === key) return;
    lastAppliedRef.current = key;
    onApplyGraph(graph);
  };

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/workflows/chat",
        body: () => ({ graph: getGraph(), attachments }),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attachments, workflowId],
  );

  const initialMessages: UIMessage[] = useMemo(() => {
    if (!stored) return [];
    return stored.map((m) => ({
      id: String(m._id),
      role: m.role,
      parts: [{ type: "text" as const, text: m.text }],
    }));
  }, [stored]);

  const chat = useChat({
    id: String(workflowId),
    transport: transport as any,
    messages: (seededRef.current ? undefined : initialMessages) as any,
    onData: (dataPart: any) => {
      // Progressive generation preview arrives only through onData
      // (transient parts never land in message.parts).
      if (dataPart?.type === "data-graph-preview") {
        applyGraph("data-graph-preview", dataPart.data as WorkflowGraph);
      }
    },
    onFinish: async ({ message }: any) => {
      const parts = message.parts as Array<any>;
      const text = parts
        .filter((p: any): p is { type: "text"; text: string } => p.type === "text")
        .map((p: any) => p.text)
        .join("");
      const isErrorReply = parts.some((p: any) => p?.type === "data-error");
      // Keep-until-replaced: persist only successful replies. Retries replace
      // the previous assistant row; normal sends append a new one.
      if (text.trim() && !isErrorReply) {
        if (regeneratingRef.current) {
          await replaceLatestAssistant({ workflowId, text });
        } else {
          await addMessage({ workflowId, role: "assistant", text });
        }
      }
      regeneratingRef.current = false;
      for (const part of parts) {
        if (part?.type === "data-graph" || part?.type === "data-patch") {
          const payload = part.data as GraphPayload | undefined;
          if (payload?.graph && payload.graph.nodes) {
            applyGraph(part.type as string, payload.graph);
          }
        }
      }
    },
  });

  // seed messages once when stored loads
  useEffect(() => {
    if (seededRef.current || !stored) return;
    if (stored.length > 0 && chat.messages.length === 0) {
      chat.setMessages(initialMessages as any);
    }
    seededRef.current = true;
  }, [stored, initialMessages, chat]);

  // apply final graph/patch data parts as they land in messages
  useEffect(() => {
    for (const message of chat.messages) {
      if (message.role !== "assistant") continue;
      for (const part of message.parts as Array<any>) {
        if (part?.type === "data-graph" || part?.type === "data-patch") {
          const payload = part.data as GraphPayload | undefined;
          if (payload?.graph) applyGraph(part.type as string, payload.graph);
        }
      }
    }
  }, [chat.messages]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || chat.status === "streaming" || chat.status === "submitted") return;
    regeneratingRef.current = false;
    await addMessage({ workflowId, role: "user", text: trimmed, attachments: attachments.length ? attachments : undefined });
    const pending = attachments;
    setAttachments([]);
    await chat.sendMessage({ text: trimmed }, { body: { graph: getGraph(), attachments: pending } });
  };

  const regenerate = () => {
    regeneratingRef.current = true;
    void chat.regenerate().catch(() => {
      regeneratingRef.current = false;
    });
  };

  const removeAttachment = (key: string) => setAttachments((a) => a.filter((x) => x.key !== key));

  const uploadFile = async (file: File) => {
    setUploadError(null);
    if (file.size > MAX_FILE_BYTES) {
      setUploadError(`"${file.name}" is over the 50 MB limit.`);
      return;
    }
    setUploading(true);
    try {
      const result: any = await createUpload({
        workflowId,
        name: file.name,
        mediaType: file.type || "application/octet-stream",
        size: file.size,
      });
      const { uploadUrl, headers, attachmentId } = result as { uploadUrl: string; headers?: Record<string,string>; attachmentId: string };
      const res = await fetch(uploadUrl, { method: "PUT", headers: headers ?? {}, body: file });
      if (!res.ok) throw new Error(`Upload failed (${res.status})`);
      const att: ChatAttachment = { key: String(attachmentId), name: file.name, mediaType: file.type || "application/octet-stream", size: file.size };
      setAttachments((a) => [...a, att]);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  return {
    messages: chat.messages,
    status: chat.status,
    error: chat.error,
    stop: chat.stop,
    regenerate,
    send,
    attachments,
    setAttachments,
    removeAttachment,
    uploading,
    setUploading,
    uploadError,
    setUploadError,
    uploadFile,
  };
}
