"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Clock3,
  Copy,
  FileText,
  MoreHorizontal,
  Paperclip,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Workflow,
  X,
} from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import type { WorkflowGraph } from "@/lib/workflow-graph";
import { useWorkflowChat } from "./use-workflow-chat";
import { cn } from "@/lib/utils";

function messageText(message: { parts: Array<{ type: string; text?: string }> }) {
  return message.parts
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
      aria-label="Copy response"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function WorkflowChatPanel({
  workflowId,
  workflowName,
  getGraph,
  onApplyGraph,
  onClose,
}: {
  workflowId: Id<"workflows">;
  workflowName: string;
  getGraph: () => WorkflowGraph;
  onApplyGraph: (graph: WorkflowGraph) => void;
  onClose: () => void;
}) {
  const chat = useWorkflowChat({ workflowId, getGraph, onApplyGraph });
  const [input, setInput] = useState("");
  const [actionsOpen, setActionsOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.messages, chat.status]);

  const isBusy = chat.status === "streaming" || chat.status === "submitted";
  const submit = async () => {
    const text = input.trim();
    if ((!text && chat.attachments.length === 0) || isBusy) return;
    setInput("");
    await chat.send(text);
  };

  const graph = getGraph();
  const lastAssistant = [...chat.messages].reverse().find((message) => message.role === "assistant");
  const lastAssistantText = lastAssistant ? messageText(lastAssistant) : "";
  const transcript = chat.messages
    .map((message) => `${message.role === "user" ? "You" : "Workflow assistant"}: ${messageText(message)}`)
    .filter((line) => !line.endsWith(": "))
    .join("\n\n");

  return (
    <>
      <button
        type="button"
        aria-label="Close AI assistant"
        className="fixed inset-0 z-[80] cursor-default bg-transparent"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="workflow-chat-title"
        className="fixed right-[7vw] top-1/2 z-[81] flex h-[min(920px,72vh)] w-[min(468px,24vw)] -translate-y-1/2 flex-col overflow-hidden rounded-[18px] border border-border bg-background text-foreground shadow-[0_24px_80px_rgba(0,0,0,0.12)] max-md:w-[min(468px,calc(100vw-32px))] max-sm:inset-x-2 max-sm:bottom-2 max-sm:right-2 max-sm:top-2 max-sm:h-auto max-sm:w-auto max-sm:translate-y-0"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="relative flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Sparkles className="size-4 shrink-0 text-muted-foreground" />
            <h2 id="workflow-chat-title" className="truncate text-[15px] font-medium text-foreground">
              {workflowName || "Workflow assistant"}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setActionsOpen((open) => !open)}
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="Conversation actions"
              aria-expanded={actionsOpen}
            >
              <MoreHorizontal className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (listRef.current) listRef.current.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="View earlier messages"
            >
              <Clock3 className="size-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="Close chat"
            >
              <X className="size-4" />
            </button>
          </div>
          {actionsOpen ? (
            <div className="absolute right-12 top-12 z-10 w-48 rounded-lg border border-border bg-background p-1.5 shadow-xl">
              <button
                type="button"
                disabled={!transcript}
                onClick={async () => {
                  await navigator.clipboard.writeText(transcript).catch(() => {});
                  setActionsOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Copy className="size-3.5" />
                Copy conversation
              </button>
            </div>
          ) : null}
        </header>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {chat.messages.length === 0 ? (
            <div className="flex h-full flex-col justify-end gap-4 pb-4">
              <div className="flex size-10 items-center justify-center rounded-full bg-muted text-foreground">
                <Sparkles className="size-5" />
              </div>
              <div>
                <p className="text-base font-medium text-foreground">What should this workflow do?</p>
                <p className="mt-1.5 max-w-sm text-sm leading-6 text-muted-foreground">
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
                    className="rounded-xl border border-border bg-white px-3.5 py-2.5 text-left text-sm text-foreground transition-colors hover:bg-muted"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {chat.messages.map((message) => {
                const text = messageText(message);
                if (!text) return null;
                const isUser = message.role === "user";
                const isLastAssistant = !isUser && message.id === lastAssistant?.id;
                return (
                  <article key={message.id} className={cn("flex flex-col", isUser ? "items-end" : "items-start")}>
                    {isUser ? (
                      <div className="max-w-[88%] whitespace-pre-wrap rounded-[14px] bg-muted px-3.5 py-3 text-sm leading-[1.55] text-foreground">
                        {text}
                      </div>
                    ) : (
                      <div className="w-full whitespace-pre-wrap text-[15px] leading-[1.58] text-foreground">
                        {text}
                      </div>
                    )}
                    {!isUser && isLastAssistant && !isBusy ? (
                      <div className="mt-3 flex items-center gap-2">
                        <CopyButton text={text} />
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          onClick={() => void chat.regenerate()}
                        >
                          <RotateCcw className="size-3.5" />
                          Try again
                        </button>
                      </div>
                    ) : null}
                  </article>
                );
              })}

              {lastAssistantText && graph.nodes.length > 0 ? (
                <section className="rounded-xl border border-border bg-muted/50 p-3.5" aria-label="Workflow context">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-sm font-medium text-foreground">Workflow context</span>
                    <span className="text-xs text-muted-foreground">{graph.nodes.length} steps</span>
                  </div>
                  <div className="flex items-center gap-2.5 rounded-lg px-1 py-1 text-sm text-foreground">
                    <Workflow className="size-4 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">Current workflow graph</span>
                    <span className="text-xs text-muted-foreground">{graph.edges.length} connections</span>
                  </div>
                </section>
              ) : null}

              {isBusy ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span className="inline-flex gap-1">
                    <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground" />
                    <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground [animation-delay:150ms]" />
                    <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground [animation-delay:300ms]" />
                  </span>
                  Updating workflow…
                </div>
              ) : null}
            </div>
          )}
        </div>

        {(chat.attachments.length > 0 || chat.uploadError || chat.error) ? (
          <div className="shrink-0 px-4 pb-1 pt-2.5 sm:px-5">
            {chat.attachments.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {chat.attachments.map((attachment) => (
                  <span key={attachment.key} className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1.5 text-xs text-foreground">
                    <FileText className="size-3.5 text-muted-foreground" />
                    <span className="max-w-[180px] truncate">{attachment.name}</span>
                    <button type="button" onClick={() => chat.removeAttachment(attachment.key)} className="text-muted-foreground hover:text-foreground" aria-label={`Remove ${attachment.name}`}>
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            {chat.uploadError ? <p className="mb-1 text-xs text-destructive">{chat.uploadError}</p> : null}
            {chat.error ? <p className="mb-1 text-xs text-destructive">{chat.error.message}</p> : null}
          </div>
        ) : null}

        <footer className="shrink-0 px-4 pb-4 pt-1.5 sm:px-5">
          <div className="flex items-end gap-2 rounded-[18px] border border-border bg-white p-2 transition-shadow focus-within:ring-2 focus-within:ring-blue-400/35">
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
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={chat.uploading}
              className="mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
              aria-label={chat.uploading ? "Uploading attachment" : "Attach files"}
              title={chat.uploading ? "Uploading…" : "Attach files"}
            >
              <Paperclip className="size-4" />
            </button>
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void submit();
                }
              }}
              placeholder="Ask AI anything…"
              className="max-h-36 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1 py-1.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
              rows={1}
              aria-label="Message the workflow assistant"
            />
            {isBusy ? (
              <button
                type="button"
                onClick={() => void chat.stop()}
                className="mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90"
                aria-label="Stop generating"
              >
                <Square className="size-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void submit()}
                disabled={!input.trim() && chat.attachments.length === 0}
                className="mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90 disabled:opacity-40"
                aria-label="Send message"
              >
                <Send className="size-3.5" />
              </button>
            )}
          </div>
        </footer>
      </aside>
    </>
  );
}
