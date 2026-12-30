import { cache } from "react";

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { JsonLd } from "@/components/JsonLd";
import { getClub } from "@/lib/api";
import { keepLastPage } from "@/lib/isr";
import { clubMetadata } from "@/lib/metadata";
import { clubBreadcrumbs } from "@/lib/structuredData";

import { ClubClient } from "./ClubClient";

export const revalidate = 3600;

// Built on the first visit: building them all up front would swamp the data provider.
export function generateStaticParams() {
  return [];
}

const loadClub = cache(async (id: string) => {
  if (!/^[1-9]\d{0,8}$/.test(id)) {
    notFound();
  }
  const club = await getClub(Number(id), {
    signal: AbortSignal.timeout(5000),
  }).catch(keepLastPage);
  if (club && !club.matches) {
    keepLastPage(new Error("Club matches failed to load"));
  }
  return club ?? notFound();
});

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return clubMetadata((await loadClub((await params).id)).team);
}

export default async function ClubPage({ params }: Props) {
  const club = await loadClub((await params).id);
  const breadcrumbs = clubBreadcrumbs(club.team.name, [
    ...(club.matches?.recent ?? []),
    ...(club.matches?.upcoming ?? []),
  ]);
  return (
    <>
      {breadcrumbs && <JsonLd data={breadcrumbs} />}
      <ClubClient initial={club} />
    </>
  );
}
