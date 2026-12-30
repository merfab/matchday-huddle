"use client";

import { useEffect, useRef } from "react";

import { cn } from "@/lib/cn";

interface DrawerPanelProps {
  isOpen: boolean;
  label: string;
  onClose: () => void;
  onClosed: () => void;
  children: React.ReactNode;
}

const CLOSE_MS = 200;

// Native modal <dialog> so the browser handles the focus trap, inert page and Escape.
// Closing slides out, then closes on a timer (not animationend, which can fail to fire).
export function DrawerPanel({
  isOpen,
  label,
  onClose,
  onClosed,
  children,
}: DrawerPanelProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(
    () => () => {
      document.body.style.overflow = "";
    },
    [],
  );

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
        document.body.style.overflow = "hidden";
      }
      return;
    }
    if (!dialog.open) {
      return;
    }
    const isReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const timer = setTimeout(() => dialog.close(), isReduced ? 0 : CLOSE_MS);
    return () => clearTimeout(timer);
  }, [isOpen]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        // Also reached when the browser force-closes (e.g. a repeated Escape).
        document.body.style.overflow = "";
        if (isOpen) {
          onClose();
        }
        onClosed();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className={cn(
        "m-0 ml-auto h-full max-h-none w-full max-w-none overflow-y-auto border-l border-white/10 bg-slate-900 p-0 text-slate-200 shadow-2xl scrollbar-thin backdrop:bg-black/60 backdrop:backdrop-blur-xs open:animate-[drawer-in_250ms_ease-out] motion-reduce:animate-none sm:w-[440px]",
        !isOpen &&
          "open:animate-[drawer-out_200ms_ease-in_forwards] backdrop:opacity-0 backdrop:transition-opacity",
      )}
    >
      {children}
    </dialog>
  );
}

export function DrawerHeader({
  title,
  onClose,
}: {
  title: string;
  onClose: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between border-b border-white/8 px-5 py-4">
      <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
        {title}
      </span>
      <button
        type="button"
        aria-label="Close"
        autoFocus
        onClick={onClose}
        className="rounded-lg p-1 text-slate-500 transition hover:bg-white/5 hover:text-white"
      >
        <svg
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M6 18L18 6M6 6l12 12"
          />
        </svg>
      </button>
    </div>
  );
}

export function DrawerMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-slate-400">
      {children}
    </div>
  );
}

export function DrawerSkeleton() {
  return (
    <div className="animate-pulse space-y-4 px-5 py-6">
      <div className="flex items-center gap-4">
        <div className="h-16 w-16 rounded-2xl bg-white/5" />
        <div className="flex-1 space-y-2">
          <div className="h-5 w-40 rounded-sm bg-white/5" />
          <div className="h-3 w-28 rounded-sm bg-white/5" />
        </div>
      </div>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-10 rounded-xl bg-white/5" />
      ))}
    </div>
  );
}
