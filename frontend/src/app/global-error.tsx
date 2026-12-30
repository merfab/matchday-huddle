"use client";

import ErrorPage from "./error";
import "./globals.css";

// Replaces the whole document when the root layout itself fails.
export default function GlobalError(props: Parameters<typeof ErrorPage>[0]) {
  return (
    <html lang="en">
      <body className="app-shell min-h-screen text-white font-sans antialiased">
        <title>Something went wrong | Matchday Huddle</title>
        <ErrorPage {...props} />
      </body>
    </html>
  );
}
