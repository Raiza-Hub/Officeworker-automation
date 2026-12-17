"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  FileText,
  MoreHorizontal,
  Paperclip,
  RotateCcw,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useDraggableSpring2D, useSpringValue } from "./fluid-spring";

export type ChatMessageItem = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

export type ChatSourceItem = {
  id: string;
  label: string;
  meta?: string;
  icon?: ReactNode;
  onClick?: () => void;
};

export type ChatAttachmentItem = {
  key: string;
  name: string;
};

/**
 * Crisp 4-point AI sparkle mark matching the screenshot's header & FAB icon.
 */
export function SparkleMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M10.5 2.5C10.9 6.6 13.4 9.1 17.5 9.5C13.4 9.9 10.9 12.4 10.5 16.5C10.1 12.4 7.6 9.9 3.5 9.5C7.6 9.1 10.1 6.6 10.5 2.5Z" />
      <path d="M18.5 14.5C18.75 16.5 19.75 17.5 21.75 17.75C19.75 18 18.75 19 18.5 21C18.25 19 17.25 18 15.25 17.75C17.25 17.5 18.25 16.5 18.5 14.5Z" />
    </svg>
  );
}

/**
 * Renders assistant prose with clean hierarchy for section headings and numbered lists,
 * matching the screenshot's structured task layout while handling arbitrary text gracefully.
 */
function StructuredAssistantText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1 text-[12.5px] leading-[1.45] tracking-normal text-zinc-200">
      {lines.map((rawLine, index) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={index} className="h-1" />;
        }

        const numbered = /^(\d+)\.\s+(.*)$/.exec(line);
        if (numbered) {
          return (
            <div key={index} className="flex items-start gap-2 pl-0.5">
              <span className="w-2.5 shrink-0 select-none text-[12px] font-medium tabular-nums text-zinc-500">
                {numbered[1]}
              </span>
              <span className="min-w-0 flex-1 text-zinc-200">{numbered[2]}</span>
            </div>
          );
        }

        const isHeading = line.endsWith(":") && line.length <= 64;
        if (isHeading) {
          return (
            <p
              key={index}
              className={cn(
                "text-[12.5px] font-medium tracking-[-0.005em] text-zinc-100",
                index > 0 && "pt-1.5",
              )}
            >
              {line}
            </p>
          );
        }

        return (
          <p key={index} className="whitespace-pre-wrap text-zinc-200">
            {rawLine}
          </p>
        );
      })}
    </div>
  );
}

function CopyResponseButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      aria-label="Copy response"
      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-zinc-400 transition-[background-color,color,transform] duration-100 ease-out hover:bg-white/[0.07] hover:text-zinc-100 active:scale-[0.95]"
    >
      {copied ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

export type AiChatbotShellProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  timestampLabel?: string;
  messages: ChatMessageItem[];
  isBusy?: boolean;
  busyLabel?: string;
  input: string;
  onInputChange: (value: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  onRegenerate?: () => void;
  sources?: ChatSourceItem[];
  sourcesTitle?: string;
  attachments?: ChatAttachmentItem[];
  onRemoveAttachment?: (key: string) => void;
  onAttachClick?: () => void;
  uploading?: boolean;
  errorText?: string | null;
  emptyState?: ReactNode;
  showBackdropScrim?: boolean;
  onClear?: () => void;
};

export function AiChatbotShell({
  open,
  onClose,
  title,
  timestampLabel = "Today 12:43 PM",
  messages,
  isBusy = false,
  busyLabel = "Thinking…",
  input,
  onInputChange,
  onSubmit,
  onStop,
  onRegenerate,
  sources = [],
  sourcesTitle,
  attachments = [],
  onRemoveAttachment,
  onAttachClick,
  uploading = false,
  errorText,
  emptyState,
  showBackdropScrim = false,
  onClear,
}: AiChatbotShellProps) {
  const [actionsOpen, setActionsOpen] = useState(false);
  const [composerHeight, setComposerHeight] = useState(20);
  const panelRef = useRef<HTMLElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Morph composer from full pill (20px) toward rounded-lg (10px) as new lines form.
  const radiusProgress = Math.min(1, Math.max(0, composerHeight - 20) / 44);
  const inputRadius = useSpringValue(20 - radiusProgress * 10, {
    dampingRatio: 1.0,
    response: 0.24,
  });

  // Critically damped spring (dampingRatio 1.0, response 0.32s) for panel enter/exit,
  // anchored to the bottom-right trigger so enter & exit share a symmetric path.
  const openProgress = useSpringValue(open ? 1 : 0, {
    dampingRatio: 1.0,
    response: 0.32,
  });

  const { offset, isDragging, resetPosition, dragHandlers } = useDraggableSpring2D(panelRef);

  useEffect(() => {
    if (!open) resetPosition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActionsOpen(false);
        onClose();
      }
    };
    const onPointerDownOutside = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (actionsRef.current && !actionsRef.current.contains(target)) {
        setActionsOpen(false);
      }
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        !target.closest("[data-ai-chatbot-fab]") &&
        !target.closest("[data-ai-chatbot-trigger]")
      ) {
        setActionsOpen(false);
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDownOutside);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDownOutside);
    };
  }, [open, onClose]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, isBusy]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(el.scrollHeight, 96);
    el.style.height = `${nextHeight}px`;
    setComposerHeight(nextHeight);
  }, [input]);

  if (!open && openProgress <= 0.002) return null;

  const clamped = Math.max(0, Math.min(1, openProgress));
  const scale = 0.88 + 0.12 * clamped;
  const enterTranslateY = (1 - clamped) * 20;
  const blurRadius = (1 - clamped) * 6;

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const resolvedSourcesTitle =
    sourcesTitle ?? `${sources.length} ${sources.length === 1 ? "source" : "sources"} found`;

  const canSend = (input.trim().length > 0 || attachments.length > 0) && !isBusy;

  return (
    <>
      {showBackdropScrim ? (
        <button
          type="button"
          aria-label="Close AI assistant"
          onClick={onClose}
          style={{ opacity: clamped }}
          className={cn(
            "fixed inset-0 z-[80] cursor-default bg-black/30 backdrop-blur-[2px]",
            !open && "pointer-events-none",
          )}
        />
      ) : null}

      <aside
        ref={panelRef}
        role="dialog"
        aria-modal={showBackdropScrim ? "true" : undefined}
        aria-labelledby="ai-chatbot-title"
        onClick={(event) => event.stopPropagation()}
        style={{
          opacity: clamped,
          transformOrigin: "bottom right",
          transform: `translate3d(${offset.x}px, ${offset.y + enterTranslateY}px, 0) scale(${scale})`,
          filter: blurRadius > 0.2 ? `blur(${blurRadius.toFixed(2)}px)` : undefined,
          willChange: "transform, opacity",
        }}
        className={cn(
          "apple-chat-surface fixed bottom-20 right-6 z-[81] flex h-[min(540px,calc(100svh-104px))] w-[min(352px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-white/[0.10] bg-[#141414] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_24px_80px_rgba(0,0,0,0.62)]",
          "max-sm:inset-x-3 max-sm:bottom-20 max-sm:right-3 max-sm:w-auto",
          !open && "pointer-events-none",
          isDragging && "select-none",
        )}
      >
        {/* Header — 1:1 draggable handle */}
        <header
          {...dragHandlers}
          onPointerUp={(e) => dragHandlers.onPointerUp(e, onClose)}
          onPointerCancel={(e) => dragHandlers.onPointerCancel(e)}
          className="relative z-10 flex shrink-0 cursor-grab touch-none items-center justify-between gap-2 border-b border-white/[0.06] px-3.5 py-2.5 active:cursor-grabbing"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <SparkleMark className="size-3.5 shrink-0 text-[#5893f8]" />
            <h2
              id="ai-chatbot-title"
              className="truncate text-[13px] font-medium tracking-[-0.015em] text-zinc-100"
            >
              {title}
            </h2>
          </div>

          <div ref={actionsRef} className="relative flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => setActionsOpen((prev) => !prev)}
              aria-label="Conversation actions"
              aria-expanded={actionsOpen}
              className="flex size-6 items-center justify-center rounded-full text-zinc-400 transition-[background-color,color,transform] duration-100 ease-out hover:bg-white/[0.08] hover:text-zinc-100 active:scale-[0.92]"
            >
              <MoreHorizontal className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat"
              className="flex size-6 items-center justify-center rounded-full text-zinc-400 transition-[background-color,color,transform] duration-100 ease-out hover:bg-white/[0.08] hover:text-zinc-100 active:scale-[0.92]"
            >
              <X className="size-3.5" />
            </button>

            {actionsOpen ? (
              <div className="absolute right-6 top-7 z-20 min-w-[84px] rounded-lg border border-white/[0.10] bg-[#1e2024]/95 p-0.5 shadow-xl backdrop-blur-xl">
                <button
                  type="button"
                  disabled={messages.length === 0 || !onClear}
                  onClick={() => {
                    onClear?.();
                    setActionsOpen(false);
                  }}
                  className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11.5px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.08] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="size-3 text-zinc-400" />
                  Clear
                </button>
              </div>
            ) : null}
          </div>
        </header>

        {/* Scrollable conversation body with subtle scroll-edge fade */}
        <div className="relative min-h-0 flex-1">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-4 bg-gradient-to-b from-[#141414]/90 to-transparent"
          />

          <div
            ref={listRef}
            className="absolute inset-0 overflow-y-auto overscroll-contain px-3.5 pb-2 pt-2 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]"
          >
            {messages.length === 0 ? (
              emptyState ?? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                  <SparkleMark className="size-5 text-[#5893f8]" />
                  <p className="text-[13px] font-medium text-zinc-200">How can I help today?</p>
                  <p className="max-w-[220px] text-[12px] leading-4 text-zinc-500">
                    Ask a question or describe what you want to organize.
                  </p>
                </div>
              )
            ) : (
              <div className="flex flex-col gap-3">
                {timestampLabel ? (
                  <div className="text-center text-[10.5px] font-medium tracking-[0.01em] text-zinc-500">
                    {timestampLabel}
                  </div>
                ) : null}

                {messages.map((message) => {
                  const isUser = message.role === "user";
                  const isLastAssistant = !isUser && message.id === lastAssistant?.id;

                  return (
                    <article
                      key={message.id}
                      className={cn("flex flex-col", isUser ? "items-end" : "items-start")}
                    >
                      {isUser ? (
                        <div className="max-w-[85%] whitespace-pre-wrap rounded-xl bg-white/[0.08] px-3 py-2 text-[12.5px] leading-[1.45] text-zinc-200">
                          {message.text}
                        </div>
                      ) : (
                        <div className="w-full">
                          <StructuredAssistantText text={message.text} />
                        </div>
                      )}

                      {!isUser && isLastAssistant && !isBusy ? (
                        <div className="mt-1.5 flex w-full items-center justify-end gap-1">
                          <CopyResponseButton text={message.text} />
                          {onRegenerate ? (
                            <button
                              type="button"
                              onClick={onRegenerate}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-zinc-400 transition-[background-color,color,transform] duration-100 ease-out hover:bg-white/[0.07] hover:text-zinc-100 active:scale-[0.95]"
                            >
                              <RotateCcw className="size-3" />
                              <span>Try again</span>
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                  );
                })}

                {sources.length > 0 && !isBusy ? (
                  <section
                    aria-label={resolvedSourcesTitle}
                    className="rounded-xl border border-white/[0.07] bg-white/[0.035] p-2.5"
                  >
                    <p className="mb-1.5 text-[11px] font-medium tracking-[0.005em] text-zinc-400">
                      {resolvedSourcesTitle}
                    </p>
                    <div className="flex flex-col gap-0.5">
                      {sources.map((source) => (
                        <button
                          key={source.id}
                          type="button"
                          onClick={source.onClick}
                          className="group flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12px] text-zinc-200 transition-[background-color,transform] duration-100 ease-out hover:bg-white/[0.05] active:scale-[0.99]"
                        >
                          <span className="flex size-3.5 shrink-0 items-center justify-center text-zinc-400">
                            {source.icon ?? <FileText className="size-3" />}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{source.label}</span>
                          {source.meta ? (
                            <span className="shrink-0 text-[10.5px] text-zinc-500">{source.meta}</span>
                          ) : null}
                          <ExternalLink className="size-3 shrink-0 text-zinc-500 transition-colors group-hover:text-zinc-300" />
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                {isBusy ? (
                  <div className="flex items-center gap-2 text-[12.5px] text-zinc-400">
                    <span className="inline-flex gap-1">
                      <span className="size-1.5 animate-pulse rounded-full bg-[#5893f8]" />
                      <span className="size-1.5 animate-pulse rounded-full bg-[#5893f8] [animation-delay:150ms]" />
                      <span className="size-1.5 animate-pulse rounded-full bg-[#5893f8] [animation-delay:300ms]" />
                    </span>
                    <span>{busyLabel}</span>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* Attachments & inline error feedback */}
        {attachments.length > 0 || errorText ? (
          <div className="shrink-0 px-3.5 pb-1 pt-1.5">
            {attachments.length > 0 ? (
              <div className="mb-1.5 flex flex-wrap gap-1.5">
                {attachments.map((attachment) => (
                  <span
                    key={attachment.key}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.06] px-2.5 py-1 text-[11.5px] text-zinc-200"
                  >
                    <FileText className="size-3 text-zinc-400" />
                    <span className="max-w-[160px] truncate">{attachment.name}</span>
                    {onRemoveAttachment ? (
                      <button
                        type="button"
                        onClick={() => onRemoveAttachment(attachment.key)}
                        aria-label={`Remove ${attachment.name}`}
                        className="text-zinc-400 transition-colors hover:text-zinc-100"
                      >
                        <X className="size-3" />
                      </button>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : null}
            {errorText ? <p className="text-[11.5px] text-red-400">{errorText}</p> : null}
          </div>
        ) : null}

        {/* Composer footer (no Find in / AI Assistant pills, spring-morphing radius) */}
        <footer className="shrink-0 px-3 pb-3 pt-1.5">
          <div
            style={{ borderRadius: `${inputRadius.toFixed(2)}px` }}
            className="flex items-end gap-1.5 border border-white/[0.10] bg-[#101114]/95 py-1.5 pl-3.5 pr-1.5 transition-colors focus-within:border-white/[0.20]"
          >
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(event) => onInputChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (canSend) onSubmit();
                }
              }}
              placeholder="Ask AI anything..."
              rows={1}
              aria-label="Ask AI anything"
              className="max-h-24 min-h-[24px] min-w-0 flex-1 resize-none bg-transparent py-0.5 text-[13px] leading-[20px] text-zinc-100 outline-none focus:outline-none focus-visible:outline-none placeholder:text-zinc-500"
            />

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onAttachClick}
                disabled={uploading || !onAttachClick}
                aria-label={uploading ? "Uploading attachment" : "Attach file"}
                title={uploading ? "Uploading…" : "Attach file"}
                className="flex size-6 items-center justify-center rounded-full text-zinc-400 transition-[background-color,color,transform] duration-100 ease-out hover:bg-white/[0.08] hover:text-zinc-200 active:scale-[0.92] disabled:opacity-45"
              >
                <Paperclip className="size-3.5" />
              </button>

              {isBusy && onStop ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generating"
                  className="flex size-6 items-center justify-center rounded-full bg-zinc-200 text-zinc-950 transition-[background-color,transform] duration-100 ease-out hover:bg-white active:scale-[0.92]"
                >
                  <Square className="size-2.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onSubmit}
                  disabled={!canSend}
                  aria-label="Send message"
                  className="flex size-6 items-center justify-center rounded-full bg-[#3b82f6] text-white shadow-[0_2px_10px_rgba(59,130,246,0.45)] transition-[background-color,transform,opacity] duration-100 ease-out hover:bg-[#2563eb] active:scale-[0.92] disabled:bg-white/[0.09] disabled:text-zinc-500 disabled:shadow-none"
                >
                  <ArrowUp className="size-3.5 stroke-[2.25]" />
                </button>
              )}
            </div>
          </div>
        </footer>
      </aside>
    </>
  );
}

/**
 * Floating bottom-right sparkle launcher button, anchored to the chatbot panel's origin.
 */
export function AiChatbotFab({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      data-ai-chatbot-fab
      onClick={onToggle}
      aria-label={open ? "Close AI assistant" : "Open AI assistant"}
      aria-expanded={open}
      className={cn(
        "apple-chat-surface fixed bottom-5 right-6 z-[82] flex size-11 items-center justify-center rounded-full border border-white/[0.12] bg-[#141414] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_10px_30px_rgba(0,0,0,0.55)] transition-[background-color,transform,border-color] duration-100 ease-out hover:border-white/[0.2] hover:bg-[#1c1c1c] active:scale-[0.92]",
        open && "border-[#3b82f6]/50 text-[#60a5fa]",
      )}
    >
      <SparkleMark className="size-5" />
    </button>
  );
}
