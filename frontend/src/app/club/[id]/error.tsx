"use client";

import { ClubClient } from "./ClubClient";

// The server couldn't build the page, so the browser loads it and offers Try again.
export default function ClubError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  // No digest means a browser crash, which the root error page reports.
  if (!error.digest) {
    throw error;
  }
  return (
    <>
      <title>Club | Matchday Huddle</title>
      <ClubClient />
    </>
  );
}
