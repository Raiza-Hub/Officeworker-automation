"use client";

import { useRef, useState } from "react";
import { Calendar, CheckSquare } from "lucide-react";
import {
  AiChatbotFab,
  AiChatbotShell,
  type ChatAttachmentItem,
  type ChatMessageItem,
  type ChatSourceItem,
} from "@/components/ai-chat/ai-chatbot-shell";

const INITIAL_MESSAGES: ChatMessageItem[] = [
  {
    id: "m-1",
    role: "user",
    text: "Hi, I need help organizing my tasks for today. Can you create a to-do list for me? Here are the tasks I need to accomplish",
  },
  {
    id: "m-2",
    role: "assistant",
    text: [
      "Work-Related Tasks:",
      "1. Finish the UX design mockup for the new dashboard by noon.",
      "2. Attend the team meeting at 2 PM.",
      "3. Review and respond to emails.",
      "",
      "Personal Errands:",
      "1. Pick up groceries.",
      "2. Drop off a package at the post office.",
      "3. Call my bank to sort out an issue with my account.",
    ].join("\n"),
  },
];

const SOURCES: ChatSourceItem[] = [
  {
    id: "s-1",
    label: "Project Schedule",
    icon: <Calendar className="size-3.5 text-amber-400" />,
  },
  {
    id: "s-2",
    label: "Weekly Task Planner",
    icon: <CheckSquare className="size-3.5 text-[#5893f8]" />,
  },
];

export default function DevChatPreviewPage() {
  const [open, setOpen] = useState(true);
  const [messages, setMessages] = useState<ChatMessageItem[]>(INITIAL_MESSAGES);
  const [attachments, setAttachments] = useState<ChatAttachmentItem[]>([]);
  const [input, setInput] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const sendMessage = () => {
    const trimmed = input.trim();
    if ((!trimmed && attachments.length === 0) || isBusy) return;
    const userMsg: ChatMessageItem = {
      id: `m-${Date.now()}`,
      role: "user",
      text: trimmed || `Attached ${attachments.map((a) => a.name).join(", ")}`,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setAttachments([]);
    setIsBusy(true);

    setTimeout(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `m-${Date.now()}-reply`,
          role: "assistant",
          text: [
            "Updated Schedule:",
            `1. Added "${trimmed}" to your afternoon block.`,
            "2. Kept your 2 PM team meeting and noon mockup deadline prioritized.",
          ].join("\n"),
        },
      ]);
      setIsBusy(false);
    }, 650);
  };

  const regenerate = () => {
    if (isBusy) return;
    setIsBusy(true);
    setTimeout(() => {
      setMessages((prev) => {
        const lastIdx = [...prev].reverse().findIndex((m) => m.role === "assistant");
        if (lastIdx === -1) return prev;
        const targetIdx = prev.length - 1 - lastIdx;
        const next = [...prev];
        next[targetIdx] = {
          ...next[targetIdx],
          text: [
            "Work-Related Tasks (Prioritized):",
            "1. Finish the UX design mockup for the new dashboard by 12:00 PM.",
            "2. Review and respond to urgent emails before 2:00 PM.",
            "3. Attend the team meeting at 2:00 PM.",
            "",
            "Personal Errands:",
            "1. Drop off the package at the post office.",
            "2. Call your bank regarding the account issue.",
            "3. Pick up groceries on the way home.",
          ].join("\n"),
        };
        return next;
      });
      setIsBusy(false);
    }, 550);
  };

  return (
    <main className="relative min-h-svh overflow-hidden bg-[#0c0d10] text-zinc-100">
      {/* Subtle ambient background simulating the blurred workspace behind the floating panel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(59,130,246,0.08),transparent_45%),radial-gradient(circle_at_80%_75%,rgba(255,255,255,0.04),transparent_40%)]"
      />
      <div className="relative z-10 mx-auto max-w-4xl px-6 py-10 opacity-35 blur-[2px] select-none">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-zinc-100">User management</h1>
            <p className="mt-1 text-sm text-zinc-400">
              Manage your team members and their account permissions here.
            </p>
          </div>
        </div>
        <div className="space-y-2.5 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center justify-between rounded-lg border border-white/[0.04] bg-white/[0.02] px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <div className="size-7 rounded-full bg-white/[0.08]" />
                <div className="h-3 w-32 rounded bg-white/[0.08]" />
              </div>
              <div className="h-3 w-44 rounded bg-white/[0.06]" />
              <div className="h-3 w-24 rounded bg-white/[0.05]" />
            </div>
          ))}
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        className="hidden"
        multiple
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length === 0) return;
          setAttachments((prev) => [
            ...prev,
            ...files.map((file, idx) => ({ key: `${Date.now()}-${idx}-${file.name}`, name: file.name })),
          ]);
        }}
      />

      <AiChatbotShell
        open={open}
        onClose={() => setOpen(false)}
        title="Daily schedule and reminders"
        timestampLabel="Today 12:43 PM"
        messages={messages}
        isBusy={isBusy}
        input={input}
        onInputChange={setInput}
        onSubmit={sendMessage}
        onStop={() => setIsBusy(false)}
        onRegenerate={regenerate}
        onClear={() => {
          setMessages([]);
          setAttachments([]);
        }}
        attachments={attachments}
        onRemoveAttachment={(key) => setAttachments((prev) => prev.filter((a) => a.key !== key))}
        onAttachClick={() => fileRef.current?.click()}
        sources={SOURCES}
        sourcesTitle="2 sources found"
      />

      <AiChatbotFab open={open} onToggle={() => setOpen((prev) => !prev)} />
    </main>
  );
}
