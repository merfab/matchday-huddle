"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import dynamic from "next/dynamic";

import { usePageContext } from "@/lib/PageContext";
import { type ChatMessage, streamChat } from "@/lib/api";

import type { UiMessage } from "./ChatPanel";

// Heavy panel (markdown lib, suggestions, message rendering) only loads on first open.
// SSR off because the panel uses browser-only refs and we never need it server-side anyway.
const ChatPanel = dynamic(
  () => import("./ChatPanel").then((m) => ({ default: m.ChatPanel })),
  { ssr: false },
);

const CHAT_ENABLED =
  (process.env.NEXT_PUBLIC_CHAT_ENABLED ?? "true").toLowerCase() !== "false";
// Cap history sent to the API. The full transcript stays in local state for the user.
// Kimi's API is stateless — every turn re-sends history, so unbounded growth = unbounded $.
const HISTORY_LIMIT =
  Number(process.env.NEXT_PUBLIC_CHAT_HISTORY_MAX_MESSAGES) || 20;

const newId = () => Math.random().toString(36).slice(2, 10);

export function ChatDock() {
  if (!CHAT_ENABLED) {
    return null;
  }
  return <ChatDockInner />;
}

function ChatDockInner() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [currentTool, setCurrentTool] = useState<string | null>(null);
  const pageContext = usePageContext();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || streaming) {
        return;
      }

      const userMsg: UiMessage = {
        id: newId(),
        role: "user",
        content: trimmed,
      };
      const assistantId = newId();
      const assistantMsg: UiMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
      };
      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      setInput("");
      setStreaming(true);
      setFetching(false);
      setCurrentTool(null);

      const controller = new AbortController();
      abortRef.current = controller;

      const fullHistory: ChatMessage[] = [
        ...messages.map(({ role, content }) => ({ role, content })),
        { role: "user", content: trimmed },
      ];
      const history = fullHistory.slice(-HISTORY_LIMIT);

      try {
        await streamChat(history, {
          context: pageContext,
          onStatus: (tool) => {
            setFetching(true);
            setCurrentTool(tool);
          },
          onDelta: (chunk) => {
            setFetching(false);
            setCurrentTool(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + chunk } : m,
              ),
            );
          },
          signal: controller.signal,
        });
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          return;
        }
        const message = (err as Error).message || "Something went wrong.";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: m.content ? `${m.content}\n\n_${message}_` : message,
                  error: !m.content,
                }
              : m,
          ),
        );
      } finally {
        setStreaming(false);
        setFetching(false);
        setCurrentTool(null);
        abortRef.current = null;
      }
    },
    [messages, streaming, pageContext],
  );

  const stop = () => abortRef.current?.abort();

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Chat with Statto"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        // Floating over a phone page hides content at any corner, so there it sits in the navbar.
        className="fixed right-4 top-3 z-50 flex h-8 w-8 items-center justify-center rounded-full bg-linear-to-br from-fuchsia-500 to-violet-600 text-white shadow-card transition-transform hover:scale-105 lg:bottom-4 lg:top-auto lg:h-14 lg:w-14"
      >
        {open ? <CloseIcon /> : <ChatIcon />}
      </button>

      {open && (
        <ChatPanel
          messages={messages}
          input={input}
          streaming={streaming}
          fetching={fetching}
          currentTool={currentTool}
          onSend={send}
          onSetInput={setInput}
          onStop={stop}
          onClose={() => {
            setOpen(false);
            buttonRef.current?.focus();
          }}
        />
      )}
    </>
  );
}

function ChatIcon() {
  return (
    <svg
      className="h-4 w-4 lg:h-5.5 lg:w-5.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      className="h-4 w-4 lg:h-4.5 lg:w-4.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
