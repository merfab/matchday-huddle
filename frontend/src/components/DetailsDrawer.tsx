"use client";

import { useCallback, useState } from "react";

import { ClubDrawer } from "@/components/ClubDrawer";
import { DrawerPanel } from "@/components/DrawerPanel";
import { MatchDrawer } from "@/components/MatchDrawer";
import { PlayerDrawer } from "@/components/PlayerDrawer";

type DrawerTarget =
  | { type: "club"; id: number; name: string }
  | { type: "player"; id: number; name: string }
  | { type: "match"; id: number }
  | null;

// Match, club and player details, which link to each other. Render `drawer` once on the page.
export function useDetailsDrawer() {
  // The target outlives isOpen so content stays put while the drawer slides out.
  const [target, setTarget] = useState<DrawerTarget>(null);
  const [isOpen, setIsOpen] = useState(false);

  const openClub = useCallback((id: number, name: string) => {
    setTarget({ type: "club", id, name });
    setIsOpen(true);
  }, []);
  const openPlayer = useCallback((id: number, name: string) => {
    setTarget({ type: "player", id, name });
    setIsOpen(true);
  }, []);
  const openMatch = useCallback((id: number) => {
    setTarget({ type: "match", id });
    setIsOpen(true);
  }, []);
  const close = useCallback(() => setIsOpen(false), []);
  const clear = useCallback(() => setTarget(null), []);

  const drawer = (
    <DrawerPanel
      isOpen={isOpen}
      label={
        target
          ? `${target.type[0].toUpperCase()}${target.type.slice(1)} details`
          : "Details"
      }
      onClose={close}
      onClosed={clear}
    >
      {target?.type === "club" && (
        <ClubDrawer
          key={target.id}
          teamId={target.id}
          onClose={close}
          onPlayerClick={openPlayer}
        />
      )}
      {target?.type === "player" && (
        <PlayerDrawer
          key={target.id}
          playerId={target.id}
          onClose={close}
          onClubClick={openClub}
        />
      )}
      {target?.type === "match" && (
        <MatchDrawer
          key={target.id}
          matchId={target.id}
          onClose={close}
          onClubClick={openClub}
        />
      )}
    </DrawerPanel>
  );

  return { openClub, openPlayer, openMatch, drawer };
}
