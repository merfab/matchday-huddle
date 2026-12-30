"use client";

import { useEffect } from "react";

import { useRouter } from "next/navigation";

// /bracket is deprecated — the bracket now lives as a tab inside /worldcup.
// We keep this route as a soft redirect so existing bookmarks / external links
// still land somewhere useful.
export default function BracketRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/worldcup#bracket");
  }, [router]);
  return (
    <div className="max-w-360 mx-auto py-12 text-center text-slate-400">
      <p>Redirecting to the World Cup bracket…</p>
    </div>
  );
}
