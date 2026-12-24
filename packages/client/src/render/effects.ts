/**
 * Passing pictures of the battle: missiles in flight, explosions, what a Spell leaves behind. They
 * show what the simulation has already done and decide nothing. Frames are slots of the original's
 * types (animations.ts).
 */

/** A run of slots of one type, played once. */
export interface Burst {
  type: string;
  first: number;
  frames: number;
  /** How long each frame stays. */
  seconds: number;
  /** Up to so much longer, by chance, the same for every frame of a run. */
  spread?: number;
  /** After its last frame it plays back to the first. */
  back?: boolean;
}

/** The frame of a run shown so many seconds after its start, or null when it is over. `seconds` is
 * what one of its frames takes. */
export function burstFrame(run: Burst, seconds: number, elapsed: number): number | null {
  // Rounded first: a tenth of a second is not quite five frames of a fiftieth.
  const shown = Math.floor(Math.max(0, elapsed) / seconds + FRAME_SLACK);

  if (shown < run.frames) {
    return shown;
  }

  const left = run.back ? 2 * run.frames - 1 - shown : -1;
  return left >= 0 ? left : null;
}

const FRAME_SLACK = 1e-6;

/* biome-ignore-start lint/style/noMagicNumbers: slots and counts of the .type files */
/**
 * The explosions of the Anim type, by the group of frames the game starts each from (the calls
 * of its explosion maker, FUN_0046a100 of netstorm.game 10.82, which name the seconds of a frame
 * too): group B, the second large one, when a unit of any size is destroyed, for the blast Spells
 * and for a Meltdown; group C, "kaboom", where an Ice Cannon's shot or its ricochet lands; group
 * D, the small one, where any other missile lands and on whatever a blast catches. Group A, the
 * first large one (`xlarge.gif`), is started by none of its seven calls.
 */
const EXPLOSIONS = {
  large: { type: 'anim', first: 35, frames: 23, seconds: 0.04 },
  middling: { type: 'anim', first: 58, frames: 8, seconds: 0.02 },
  small: { type: 'anim', first: 66, frames: 22, seconds: 0.02 },
} as const;

/** The explosion of a destroyed unit, whatever its size. */
export const DEATH_BURST: Burst = EXPLOSIONS.large;
/** On each unit hurt by the explosion of another one, a Meltdown or a blast Spell. */
export const CAUGHT_BURST: Burst = EXPLOSIONS.small;
/** Where the three large explosions of a Meltdown go up, in reaches of it from the middle of the
 * Generator (FUN_0041f070). */
export const MELTDOWN_BURSTS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [1, 0],
  [0, 1],
];

/** What a missile leaves where it lands: "kaboom" for the Ice Cannon, the small one otherwise. */
export function impactOf(shooter: string): Burst {
  return shooter === 'raincannon' ? EXPLOSIONS.middling : EXPLOSIONS.small;
}

/**
 * What a shooter throws: the type of its missile, how many bearings the type has frames for
 * (clockwise from north) and how many frames each bearing has. From the `orientations` of the
 * missile types; the Disc Thrower's disc has one picture.
 */
export const MISSILES: Readonly<
  Record<string, { type: string; bearings: number; frames: number; blast?: Burst }>
> = {
  // The Whirligig's bomb tumbles through six frames and ends in a blast of its own.
  sunflyer: {
    type: 'sunflyerbomb',
    bearings: 1,
    frames: 6,
    blast: { type: 'sunflyerbomb', first: 6, frames: 17, seconds: 0.05 },
  },
  windarcher: { type: 'bolt', bearings: 20, frames: 1 },
  raincannon: { type: 'raincannonmissile', bearings: 28, frames: 1 },
  thundercannon: { type: 'thundercannonmissile', bearings: 4, frames: 3 },
  sunarcher: { type: 'sundisc', bearings: 1, frames: 1 },
};
/** Cells a missile flies in a second, from Missile.cpp of netstorm.game 10.82: 35 for the bolt of
 * the Crossbow and the disc of the Disc Thrower, 20 for the rest (docs/game-rules.md). */
const FAST_MISSILES: ReadonlySet<string> = new Set(['windarcher', 'sunarcher']);

export function missileSpeed(shooter: string): number {
  return FAST_MISSILES.has(shooter) ? 35 : 20;
}
/** What a Sun Cannon's shot leaves where it lands: its shell has no picture, its impact has. */
export const SHELL_BURST = EXPLOSIONS.small;
/** What a shot spent on a Sun Barricade's field leaves: "Puff of dust (used when fence gets hit)". */
export const FIELD_PUFF = EXPLOSIONS.middling;

/**
 * Where a cannon's missile flies: straight along its barrel from the muzzle, to the target's
 * column when it faces north or south, to its row when east or west (Missile.cpp, FUN_004a48e0).
 */
export function alongBarrel(
  from: { x: number; y: number },
  to: { x: number; y: number },
  facing: number,
): { x: number; y: number } {
  return facing % 2 === 0 ? { x: from.x, y: to.y } : { x: to.x, y: from.y };
}

/** Where on a footprint a missile ends: for a cannon facing north, east, south or west, the side
 * of it that faces the gun, where the missile touches it; else its middle. */
export function nearSide(
  x: number,
  y: number,
  w: number,
  h: number,
  facing: number,
): [number, number] {
  const sides = [
    [w / 2, h],
    [0, h / 2],
    [w / 2, 0],
    [w, h / 2],
  ];
  const [dx, dy] = sides[facing] ?? [w / 2, h / 2];
  return [x + dx!, y + dy!];
}

/** The slot of a missile on its way along (dx, dy) in screen pixels, at a tick. */
export function missileSlot(shooter: string, dx: number, dy: number, tick: number): number {
  const { bearings, frames } = MISSILES[shooter]!;
  const turn = Math.atan2(dx, -dy) / (2 * Math.PI);
  const bearing = (Math.round(turn * bearings) + bearings) % bearings;
  return bearing * frames + (tick % frames);
}

/** What each Spell shows on a unit it touches, or at the caster for a blast. */
export const SPELL_BURSTS: Readonly<
  Record<string, { each?: Burst; air?: boolean; here?: Burst; bolt?: 'caster' | 'sky' }>
> = {
  // Thunderstorm sends a bolt from the caster to each unit; a Thunder Strike falls from the sky.
  bomblightingwave: { bolt: 'caster' },
  bomblightingzap: { bolt: 'sky' },
  // The three marks: FUN_00420e60, FUN_00420cb0 with FUN_00420ba0, FUN_00421030.
  bombheal: { each: { type: 'healeffect', first: 0, frames: 9, seconds: 0.05, spread: 0.05 } },
  bombgraviton: {
    each: { type: 'gravitationeffect', first: 0, frames: 10, seconds: 0.05, back: true },
    air: true,
  },
  bombmeteor: { each: { type: 'meteoreffect', first: 0, frames: 15, seconds: 0.01, spread: 0.04 } },
  bombexplodesmall: { here: EXPLOSIONS.large, each: EXPLOSIONS.small },
  bombexplodemedium: { here: EXPLOSIONS.large, each: EXPLOSIONS.small },
  bombexplodelarge: { here: EXPLOSIONS.large, each: EXPLOSIONS.small },
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */
