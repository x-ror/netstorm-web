/**
 * Who fights in a battle of multiplayer, and in which team. The side of a player also says where
 * his home stands (archipelago.ts): 1 and 2 face each other, and so do 3 and 4, 5 and 6, 7 and 8.
 */
import { MAX_PLAYERS } from './state.js';

/**
 * The game types: everybody for himself ("freeforall"), two teams, or all the others together
 * against the first side, which the original does not have (invented).
 */
export const TEAM_MODES = ['free', 'teams', 'hunted'] as const;
export type TeamMode = (typeof TEAM_MODES)[number];

/** How many sides a battle may have. */
export const SIDE_COUNTS: readonly number[] = Array.from(
  { length: MAX_PLAYERS - 1 },
  (_, i) => i + 2,
);

/* biome-ignore-start lint/style/noMagicNumbers: the tables of the original's game types */
/**
 * The sides of the two teams in the order they are filled. One of each is "1 vs 1" (FUN_00483110),
 * two "2 vs 2", "Red+Purple vs Blue+Yellow" (FUN_004831e0), three "3 vs 3", "North vs South"
 * (FUN_00483250). The fourth pair, the west and the east, is what is left (invented).
 */
const TEAMS = [
  [1, 6, 7, 3],
  [2, 5, 8, 4],
] as const;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

export interface Side {
  id: number;
  /** 0 is the team of the first side. */
  team: number;
}

/** The sides of a battle of so many, in the order of their numbers. Of an odd count in two teams
 * the first side's has one fewer, as in "1 vs 2". */
export function battleSides(count: number, mode: TeamMode): Side[] {
  if (mode === 'free') {
    return Array.from({ length: count }, (_, i) => ({ id: i + 1, team: i }));
  }

  const [own, others] = TEAMS;
  const friends = mode === 'teams' ? count >> 1 : 1;
  // Hunted by all, the first side faces the team opposite before those at its own side of the ring.
  const foes = [...others, ...own.slice(1).reverse()].slice(0, count - friends);
  return [
    ...own.slice(0, friends).map((id) => ({ id, team: 0 })),
    ...foes.map((id) => ({ id, team: 1 })),
  ].sort((a, b) => a.id - b.id);
}

/** The other sides of a side's team. */
export function alliesOf(sides: readonly Side[], id: number): number[] {
  const team = sides.find((side) => side.id === id)?.team;
  return sides.filter((side) => side.team === team && side.id !== id).map((side) => side.id);
}
