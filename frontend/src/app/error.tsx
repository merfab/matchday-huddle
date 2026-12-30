"use client";

import { useEffect } from "react";

import { StatusPage, TryAgain } from "@/components/StatusMessage";
import { reportError } from "@/lib/monitoring";

export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    // A digest means it happened on the server, which has already reported it.
    if (!error.digest) {
      reportError(error);
    }
  }, [error]);

  return (
    <StatusPage title="Something went wrong">
      Couldn&apos;t load this page. <TryAgain onClick={retry} />
    </StatusPage>
  );
}
