import { cache } from "react";

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getPlayer } from "@/lib/api";
import { keepLastPage } from "@/lib/isr";
import { playerMetadata } from "@/lib/metadata";

import { PlayerClient } from "./PlayerClient";

export const revalidate = 3600;

// Built on the first visit: building them all up front would swamp the data provider.
export function generateStaticParams() {
  return [];
}

const loadPlayer = cache(async (id: string) => {
  if (!/^[1-9]\d{0,8}$/.test(id)) {
    notFound();
  }
  const player = await getPlayer(Number(id), {
    signal: AbortSignal.timeout(5000),
  }).catch(keepLastPage);
  if (player?.isPartial) {
    keepLastPage(new Error("Player stats failed to load"));
  }
  return player ?? notFound();
});

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return playerMetadata(await loadPlayer((await params).id));
}

export default async function PlayerPage({ params }: Props) {
  return <PlayerClient initial={await loadPlayer((await params).id)} />;
}
