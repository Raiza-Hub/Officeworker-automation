"use client";

import { useEffect, useRef, useState } from "react";
import { Workflow } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import type { WorkflowGraph } from "@/lib/workflow-graph";
import { AiChatbotShell, SparkleMark, type ChatMessageItem, type ChatSourceItem } from "./ai-chatbot-shell";
import { useWorkflowChat } from "./use-workflow-chat";

function messageText(message: { parts: Array<{ type: string; text?: string }> }) {
  return message.parts
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}

export function WorkflowChatPanel({
  open,
  workflowId,
  workflowName,
  getGraph,
  onApplyGraph,
  onBusyChange,
  onClose,
}: {
  open: boolean;
  workflowId: Id<"workflows">;
  workflowName: string;
  getGraph: () => WorkflowGraph;
  onApplyGraph: (graph: WorkflowGraph, options: { final: boolean; title?: string }) => void;
  onBusyChange?: (busy: boolean) => void;
  onClose: () => void;
}) {
  const chat = useWorkflowChat({ workflowId, getGraph, onApplyGraph });
  const [input, setInput] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const isBusy = chat.status === "streaming" || chat.status === "submitted";

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);
  const submit = async () => {
    const text = input.trim();
    if ((!text && chat.attachments.length === 0) || isBusy) return;
    setInput("");
    await chat.send(text);
  };

  const messages: ChatMessageItem[] = chat.messages
    .map((message) => ({
      id: message.id,
      role: (message.role === "user" ? "user" : "assistant") as "user" | "assistant",
      text: messageText(message),
    }))
    .filter((m) => m.text.length > 0);

  const graph = getGraph();
  const hasAssistantReply = messages.some((m) => m.role === "assistant");
  const sources: ChatSourceItem[] =
    hasAssistantReply && graph.nodes.length > 0
      ? [
          {
            id: "workflow-graph",
            label: "Current workflow graph",
            meta: `${graph.nodes.length} steps · ${graph.edges.length} links`,
            icon: <Workflow className="size-3.5 text-[#5893f8]" />,
          },
        ]
      : [];

  const emptyState = (
    <div className="flex h-full flex-col justify-end gap-4 pb-3">
      <div className="flex size-10 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.06] text-[#5893f8]">
        <SparkleMark className="size-5" />
      </div>
      <div>
        <p className="text-[15px] font-medium tracking-[-0.01em] text-zinc-100">
          What should this workflow do?
        </p>
        <p className="mt-1.5 max-w-sm text-[13px] leading-5 text-zinc-400">
          Describe the task in plain language. I’ll build or update the workflow on your canvas.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        {[
          "Download a portal invoice and summarize it",
          "Onboard a new hire across tools",
          "Scrape leads and draft outreach emails",
        ].map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => setInput(suggestion)}
            className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2.5 text-left text-[13px] text-zinc-200 transition-[background-color,transform] duration-100 ease-out hover:bg-white/[0.08] active:scale-[0.99]"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        className="hidden"
        multiple
        onChange={async (event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          for (const file of files) await chat.uploadFile(file);
        }}
      />
      <AiChatbotShell
        open={open}
        onClose={onClose}
        title={workflowName || "Workflow assistant"}
        timestampLabel="Today"
        messages={messages}
        isBusy={isBusy}
        busyLabel={graph.nodes.length === 0 ? "Generating workflow…" : "Updating workflow…"}
        input={input}
        onInputChange={setInput}
        onSubmit={() => void submit()}
        onStop={() => void chat.stop()}
        onRegenerate={() => void chat.regenerate()}
        onClear={() => void chat.clear()}
        sources={sources}
        sourcesTitle="Workflow context"
        attachments={chat.attachments}
        onRemoveAttachment={chat.removeAttachment}
        onAttachClick={() => fileRef.current?.click()}
        uploading={chat.uploading}
        errorText={chat.uploadError ?? chat.error?.message ?? null}
        emptyState={emptyState}
        showBackdropScrim
      />
    </>
  );
}
