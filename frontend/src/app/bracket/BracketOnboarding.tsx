"use client";

interface Props {
  submitting: boolean;
  onRegister: (evt: React.FormEvent) => void;
}

export function BracketOnboarding({ submitting, onRegister }: Props) {
  return (
    <section className="panel-surface p-5">
      <form
        onSubmit={onRegister}
        className="flex flex-wrap md:flex-nowrap items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <h2 className="text-lg font-semibold mb-0.5">Start Picking</h2>
          <p className="text-xs text-slate-400">
            How it works: Pick winners now, set nickname when you submit.
          </p>
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="bg-violet-600 hover:bg-violet-500 disabled:opacity-60 rounded-sm px-6 py-2.5 text-[15px] font-semibold whitespace-nowrap"
        >
          {submitting ? "Starting..." : "Start Bracket"}
        </button>
      </form>
    </section>
  );
}
