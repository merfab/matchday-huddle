import Link from "next/link";

export function TryAgain({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="font-medium text-accent-300 hover:text-accent-200"
    >
      Try again
    </button>
  );
}

export function StaleNotice() {
  return (
    <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-300">
      Live updates are delayed, so scores and tables may be out of date.
    </p>
  );
}

// Stands in for a whole page that failed or doesn't exist.
export function StatusPage({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-5xl py-20 text-center text-sm text-slate-400">
      <h1 className="mb-2 text-xl font-bold text-white">{title}</h1>
      {children && <p className="mb-4">{children}</p>}
      <Link href="/" className="text-accent-300 hover:underline">
        ← Back to home
      </Link>
    </div>
  );
}
