type Picks = Record<string, string>;

/**
 * Delete the pick for `matchId` and recursively delete any downstream matches
 * whose team pool now depends on the changed result.
 *
 * `flow` maps each derived match to the two upstream match ids that feed it,
 * e.g. { qf_1: ["r16_1", "r16_2"], ... }.
 */
export function clearDownstream(
  matchId: string,
  picks: Picks,
  flow: Record<string, [string, string]>,
): void {
  for (const [nextMatch, sources] of Object.entries(flow)) {
    if (sources.includes(matchId)) {
      delete picks[nextMatch];
      clearDownstream(nextMatch, picks, flow);
    }
  }
}
