"use client";

import { memo, useEffect, useRef } from "react";

import ReactMarkdown, {
  type Components as MarkdownComponents,
} from "react-markdown";
import remarkGfm from "remark-gfm";

import { type PageFacts, usePageContext } from "@/lib/PageContext";
import { type ChatRole } from "@/lib/api";

export interface UiMessage {
  id: string;
  role: ChatRole;
  content: string;
  error?: boolean;
}

interface ChatPanelProps {
  messages: UiMessage[];
  input: string;
  streaming: boolean;
  fetching: boolean;
  currentTool: string | null;
  onSend: (text: string) => void;
  onSetInput: (v: string) => void;
  onStop: () => void;
  onClose: () => void;
}

// The server rejects longer questions.
const MAX_QUESTION_CHARS = 2000;

const TOOL_LABELS: Record<string, string> = {
  get_standings: "Checking the table…",
  get_fixtures: "Looking up fixtures…",
  get_top_scorers: "Counting goals…",
  get_team_info: "Pulling team details…",
  search_team: "Finding the team…",
  get_head_to_head: "Comparing head-to-head…",
  get_match_detail: "Loading match details…",
  get_club_matches: "Checking their matches…",
  get_premier_league_player: "Checking the player…",
  get_premier_league_absences: "Checking who's out…",
  get_news: "Pulling latest headlines…",
  get_transfer_news: "Scanning transfer wires…",
  get_match_reports: "Pulling match reports…",
  search_web_general: "Searching the web…",
  lookup_wikipedia: "Checking Wikipedia…",
};

function toolLabel(tool: string | null): string {
  if (!tool) {
    return "Looking things up…";
  }
  return TOOL_LABELS[tool] ?? "Looking things up…";
}

const LEAGUE_LABELS: Record<string, string> = {
  premier_league: "Premier League",
  la_liga: "La Liga",
  bundesliga: "Bundesliga",
  serie_a: "Serie A",
  ligue_1: "Ligue 1",
  champions_league: "Champions League",
  world_cup: "World Cup",
};

function getSuggestions(facts: PageFacts): string[] {
  const { page, league, team, player } = facts;
  if (player) {
    return [
      `How is ${player} performing this season?`,
      `Recent stats for ${player}`,
      `Latest news on ${player}`,
    ];
  }
  if (team) {
    return [
      `Recent ${team} results`,
      `${team} upcoming fixtures`,
      `Transfer rumors involving ${team}`,
    ];
  }
  if (page === "standings dashboard") {
    const label = league
      ? (LEAGUE_LABELS[league] ?? "this league")
      : "the Premier League";
    return [
      `Who's top of ${label} right now?`,
      `Top scorer in ${label} this season`,
      `Today's ${label} fixtures`,
    ];
  }
  if (page === "all matches") {
    return [
      "Today's Premier League fixtures",
      "What are the next Premier League games?",
      "Latest La Liga results",
    ];
  }
  if (page === "World Cup bracket") {
    return [
      "Who are the World Cup 2026 favorites?",
      "Which teams are dark horses?",
      "How does the 48-team format work?",
    ];
  }
  if (page === "news") {
    return [
      "Today's biggest football stories",
      "Latest transfer rumors",
      "Recent injury news",
    ];
  }
  if (page === "Fantasy Premier League") {
    return [
      "Best FPL captain pick this gameweek",
      "Top-scoring FPL players this season",
      "FPL injury concerns",
    ];
  }
  if (page === "World Cup hub") {
    return [
      "When does the 2026 World Cup start?",
      "Latest World Cup qualifier results",
      "How does the new 48-team format work?",
    ];
  }
  return [
    "Top scorers in the Premier League right now",
    "When does the Champions League resume?",
    "Latest transfer news for Real Madrid",
  ];
}

export function ChatPanel({
  messages,
  input,
  streaming,
  fetching,
  currentTool,
  onSend,
  onSetInput,
  onStop,
  onClose,
}: ChatPanelProps) {
  const pageContext = usePageContext();
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDialogElement>(null);
  const prevCountRef = useRef(messages.length);

  // Below lg the panel covers the page, so it opens as a modal: the browser then keeps the
  // keyboard inside. The desktop box leaves the page usable.
  useEffect(() => {
    const isDesktop = window.matchMedia("(min-width: 64rem)");
    const open = () => {
      const panel = panelRef.current!;
      panel.close();
      if (isDesktop.matches) {
        panel.show();
      } else {
        panel.showModal();
      }
      inputRef.current?.focus();
    };
    open();
    isDesktop.addEventListener("change", open);
    return () => isDesktop.removeEventListener("change", open);
  }, []);

  // Smart scroll: stick to bottom while user is near it; if they've scrolled up, leave them be.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const newMessage = messages.length > prevCountRef.current;
    prevCountRef.current = messages.length;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (newMessage || distFromBottom < 80) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, streaming, fetching]);

  // Sending disables the input and swaps the button, which drops focus out of the panel
  // and with it the Escape key.
  useEffect(() => {
    if (streaming || document.activeElement === document.body) {
      panelRef.current?.focus();
    }
  }, [streaming]);

  // Closing the dialog first frees the page, so focus can go back to the chat button.
  const close = () => panelRef.current?.close();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSend(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSend(input);
    }
  };

  return (
    <dialog
      ref={panelRef}
      tabIndex={-1}
      aria-label="Statto chat"
      onKeyDown={(e) => e.key === "Escape" && close()}
      // Still open when it only switched between modal and box.
      onClose={(e) => !e.currentTarget.open && onClose()}
      className="panel-in focus-visible:outline-hidden fixed inset-0 z-60 m-0 h-auto max-h-none w-auto max-w-none flex-col border border-white/10 bg-slate-950/95 p-0 text-white open:flex shadow-card backdrop-blur-md lg:inset-auto lg:z-40 lg:bottom-20 lg:right-4 lg:h-[600px] lg:w-[380px] lg:rounded-card"
    >
      <header className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-white">Statto</p>
          <p className="text-[10px] uppercase tracking-[0.18em] text-slate-400">
            Powered by Kimi
          </p>
        </div>
        <button
          type="button"
          aria-label="Close Statto"
          onClick={close}
          className="text-slate-400 hover:text-white"
        >
          <CloseIcon />
        </button>
      </header>

      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto px-4 py-3"
      >
        {messages.length === 0 ? (
          <div className="space-y-3 text-sm text-slate-400">
            <p>
              I&apos;m Statto. Ask me anything about live football: tables,
              fixtures, transfers, news.
            </p>
            <div className="flex flex-col gap-2">
              {getSuggestions(pageContext).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSend(s)}
                  className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-left text-xs text-slate-200 transition hover:border-accent-400/40 hover:bg-white/10"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) => {
            const isLast = i === messages.length - 1 && m.role === "assistant";
            const isStreamingThis = streaming && isLast;
            const status =
              isStreamingThis && !m.content
                ? fetching
                  ? "looking-up"
                  : "waiting"
                : null;
            const statusLabel =
              status === "looking-up" ? toolLabel(currentTool) : null;
            return (
              <MessageBubble
                key={m.id}
                role={m.role}
                content={m.content}
                status={status}
                statusLabel={statusLabel}
                streaming={isStreamingThis && !!m.content}
                error={!!m.error}
              />
            );
          })
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="border-t border-white/10 px-3 py-3"
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => onSetInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            maxLength={MAX_QUESTION_CHARS}
            placeholder="Message…"
            className="max-h-32 flex-1 resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-accent-400/40 focus:outline-hidden"
            disabled={streaming}
          />
          {streaming ? (
            <button
              type="button"
              onClick={onStop}
              className="rounded-lg border border-white/10 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="rounded-lg bg-accent-500/80 px-3 py-2 text-xs font-semibold text-white shadow-card hover:bg-accent-500 disabled:opacity-40"
            >
              Send
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}

type BubbleStatus = "looking-up" | "waiting" | null;

interface MessageBubbleProps {
  role: ChatRole;
  content: string;
  status: BubbleStatus;
  statusLabel: string | null;
  streaming: boolean;
  error: boolean;
}

// Memoized so non-streaming bubbles don't re-render on every delta tick.
const MessageBubble = memo(function MessageBubble({
  role,
  content,
  status,
  statusLabel,
  streaming,
  error,
}: MessageBubbleProps) {
  const isUser = role === "user";

  let bubbleClass: string;
  if (error) {
    bubbleClass = "bg-red-500/10 text-red-100 ring-1 ring-red-400/40";
  } else if (isUser) {
    bubbleClass = "bg-accent-500/25 text-white ring-1 ring-accent-400/40";
  } else {
    bubbleClass = "bg-white/5 text-slate-100 ring-1 ring-white/10";
  }

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`bubble-in max-w-[85%] wrap-break-word rounded-2xl px-3 py-2 text-sm ${bubbleClass}`}
      >
        {error ? (
          <p className="m-0 flex items-start gap-1.5">
            <span aria-hidden className="mt-px shrink-0 text-red-300">
              ⚠
            </span>
            <span>{content}</span>
          </p>
        ) : content ? (
          <>
            <MarkdownContent text={content} />
            {streaming && <span className="typing-cursor text-accent-300" />}
          </>
        ) : status === "looking-up" ? (
          <span className="italic text-slate-400">
            {statusLabel ?? "Looking things up…"}
          </span>
        ) : status === "waiting" ? (
          <PendingDots />
        ) : null}
      </div>
    </div>
  );
});

// Hoisted once at module load so ReactMarkdown sees a stable reference across
// renders — important during streaming where MessageBubble re-renders per delta.
const MARKDOWN_COMPONENTS: MarkdownComponents = {
  a: (props) => (
    <a
      {...props}
      target="_blank"
      rel="noopener noreferrer"
      className="text-accent-300 underline underline-offset-2 hover:text-accent-200 break-all"
    />
  ),
  p: (props) => <p {...props} className="mb-2 last:mb-0" />,
  ul: (props) => <ul {...props} className="my-2 list-disc space-y-1 pl-5" />,
  ol: (props) => <ol {...props} className="my-2 list-decimal space-y-1 pl-5" />,
  li: (props) => <li {...props} className="leading-snug" />,
  h1: (props) => (
    <h1 {...props} className="mb-1.5 mt-3 text-base font-semibold" />
  ),
  h2: (props) => (
    <h2 {...props} className="mb-1.5 mt-3 text-sm font-semibold" />
  ),
  h3: (props) => <h3 {...props} className="mb-1 mt-2 text-sm font-semibold" />,
  strong: (props) => <strong {...props} className="font-semibold text-white" />,
  em: (props) => <em {...props} className="italic" />,
  code: ({ className, children, ...rest }) => {
    const isBlock = /language-/.test(className || "");
    return isBlock ? (
      <code
        {...rest}
        className="block overflow-x-auto rounded-sm bg-black/40 p-2 font-mono text-[12px]"
      >
        {children}
      </code>
    ) : (
      <code
        {...rest}
        className="rounded-sm bg-white/10 px-1 py-0.5 font-mono text-[12px]"
      >
        {children}
      </code>
    );
  },
  pre: (props) => <pre {...props} className="my-2" />,
  blockquote: (props) => (
    <blockquote
      {...props}
      className="my-2 border-l-2 border-white/20 pl-3 text-slate-300"
    />
  ),
  hr: () => <hr className="my-2 border-white/10" />,
  table: (props) => (
    <div className="my-2 overflow-x-auto">
      <table {...props} className="w-full border-collapse text-xs" />
    </div>
  ),
  thead: (props) => <thead {...props} className="border-b border-white/15" />,
  tr: (props) => <tr {...props} className="hover:bg-white/5" />,
  th: (props) => (
    <th {...props} className="px-2 py-1 text-left font-semibold" />
  ),
  td: (props) => (
    <td {...props} className="border-t border-white/5 px-2 py-1 tabular-nums" />
  ),
};

const MARKDOWN_PLUGINS = [remarkGfm];

function MarkdownContent({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={MARKDOWN_PLUGINS}
      components={MARKDOWN_COMPONENTS}
    >
      {text}
    </ReactMarkdown>
  );
}

function PendingDots() {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="h-1.5 w-1.5 animate-typing rounded-full bg-slate-400 [animation-delay:0ms]" />
      <span className="h-1.5 w-1.5 animate-typing rounded-full bg-slate-400 [animation-delay:120ms]" />
      <span className="h-1.5 w-1.5 animate-typing rounded-full bg-slate-400 [animation-delay:240ms]" />
    </span>
  );
}

function CloseIcon() {
  return (
    <svg
      width="18"
      height="18"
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
