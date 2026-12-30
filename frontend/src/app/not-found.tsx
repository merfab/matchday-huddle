import type { Metadata } from "next";

import { StatusPage } from "@/components/StatusMessage";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <StatusPage title="Page not found">
      This address doesn&apos;t match any page. The menu above has every league.
    </StatusPage>
  );
}
