/**
 * New geysers during a battle, as nugget.cpp of netstorm.game 10.82 makes them: what no player
 * gets of a destroyed or salvaged unit, and the cost of every Spell cast, goes into a pool; every
 * Geyser Interval a geyser is made from the pool. "Part of its energy falls into this battle of the
 * Furies, and reappears as Geyser islands" (help 1584). See docs/game-rules.md.
 */
import type { World } from '../world.js';
import type { DeepReadonly, WorldView } from '../view.js';
import {
  GEYSER_ZONES,
  Terrain,
  TPS,
  H,
  W,
  type Building,
  type Geyser,
  type GeyserPlacement,
  type GeyserState,
  type Transport,
} from '../state.js';
import { zoneOf, type Rect } from '../archipelago.js';
import { homeIsland } from './islands.js';
import { syncRand } from '../rng.js';

/* biome-ignore-start lint/style/noMagicNumbers: the constants of nugget.cpp */
const ZONES = GEYSER_ZONES;
/** Storm Power handed to each zone at a time out of the undistributed pool (FUN_004a9410). */
const STEP = 100;
/** A geyser's islet: three by three cells, the geyser in the middle. */
const FOOT = 3;
/** Tries at a spot: per zone (FUN_004a9630), and per geyser elsewhere (FUN_004a98b0). */
const ZONE_TRIES = 255;
const SPOT_TRIES = 100;
/** Draws of a pair of zones per call of spawnBalanced (FUN_004a9be0). */
const PAIR_TRIES = 100;
/** Seeds of the spot generator: of each zone's search and the start, and of a battle's. */
const ZONE_SEED = 0xfed;
const BATTLE_SEED = 0xbeef;
/** The campaign's geyser timer (FUN_004aa060). */
const CAMPAIGN_INTERVAL = 30;
/** Geysers by each home at the start: players 1 to 4, and 5 to 8. */
const HOME_GEYSERS = 3;
const HOME_GEYSERS_HIGH = 4;
const LOW_PLAYERS = 4;
/** Cells round a home island's bounds where its own geysers go (FUN_004b7e10), and that the
 * geysers of the start keep clear of, 8 more (FUN_004aa9f0). */
const HOME_MARGIN = 4;
const HOME_CLEARANCE = 8;
/** The rectangle of a battle whose map brings no islands: all but so many cells at each edge. */
const EDGE = 16;
/** Chunks the field reaches beyond the four in the middle, across and down, are what the count of
 * geysers at the start goes by (`padX + padY`): 6 for a Large map. */
const PAD_BASE = 2;
const CHUNK = 16;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

interface Spot {
  allow: { island: boolean; sky: boolean };
  /** Spots of the homes no geyser may take. */
  avoid: Rect[];
}

const WHOLE: Rect = { x0: EDGE, y0: EDGE, x1: W - EDGE, y1: H - EDGE };

/** The machinery as the campaign runs it: the Traditional placement from the Storm Power of the
 * fallen as it is, never below the 2000 of a campaign geyser. It runs, every 30 s, only in a
 * mission whose header sets `moreGeysers` (FUN_004f8cd0: `DAT_0068ea38 = moreGeysers == 0`). */
export function campaignGeysers(more = false, due = 0): GeyserState {
  return {
    placement: 'traditional',
    interval: more ? CAMPAIGN_INTERVAL : 0,
    respawn: 1,
    floor: 0,
    pool: Array.from({ length: ZONES + 1 }, () => 0),
    loose: 0,
    next: 0,
    made: 0,
    seed: 0,
    due,
    duel: false,
    field: { ...WHOLE },
  };
}

/** A coordinate rounded as the original rounds it, `floor(v + 0.5)`. */
function round(v: number): number {
  // biome-ignore lint/style/noMagicNumbers: a half
  return Math.floor(v + 0.5);
}

/** Storm Power of a unit (FUN_004570f0): its cost, times its Level for an Altar, times one more
 * than its Upgrades for a Workshop (`?` what vtable +0x80 holds for the rest; 0 here). */
export function unitValue(
  world: Pick<WorldView, 'def'>,
  unit: DeepReadonly<Building | Transport>,
): number {
  const upgrades = unit.kind === 'building' ? unit.upgrades : 0;
  return world.def(unit.type).cost * (upgrades + 1);
}

/** Storm Power into the pool (FUN_004a9460). */
export function feed(world: World, amount: number): void {
  const g = world.geysers;
  const a = Math.trunc(Math.fround(g.respawn) * amount);

  if (g.placement !== 'balanced') {
    g.loose += a;
    return;
  }

  g.pool[0]! += a;
  distribute(g);
}

function distribute(g: GeyserState): void {
  while (g.pool[0]! >= ZONES * STEP) {
    for (let z = 1; z <= ZONES; z++) {
      g.pool[z]! += STEP;
    }

    g.pool[0]! -= ZONES * STEP;
  }
}

/**
 * One try at a spot (FUN_004aaac0): a random far corner in the rectangle, its 3×3 all sky or all
 * island, clear of everything but a depleted geyser, which the new one takes the place of. The
 * middle cell, and the depleted geyser there if any; null when the try fails.
 */
function trySpot(
  world: World,
  rect: Rect,
  state: { s: number },
  spot: Spot,
): { x: number; y: number; old: Geyser | null } | null {
  const x = round(rect.x0 + syncRand(state, Math.trunc(rect.x1 - rect.x0) + 1));
  const y = round(rect.y0 + syncRand(state, Math.trunc(rect.y1 - rect.y0) + 1));
  const [left, top] = [x - FOOT + 1, y - FOOT + 1];

  if (
    spot.avoid.some((r) => r.x0 < x && x <= r.x1 && r.y0 < y && y <= r.y1)
    || left < rect.x0
    || left > rect.x1
    || top < rect.y0
    || top > rect.y1
  ) {
    return null;
  }

  let ground: Terrain | null = null;

  for (let cy = top; cy <= y; cy++) {
    for (let cx = left; cx <= x; cx++) {
      if (!world.inside(cx, cy)) {
        return null;
      }

      const cell = world.at(cx, cy);
      const there = world.entities.get(world.occupant[cell]!);

      if (there?.kind === 'geyser' && there.stock === 0) {
        return { x: there.x, y: there.y, old: there };
      }

      const t = world.terrain[cell]! as Terrain;

      if (
        there
        || world.residenceAt(cx, cy)
        || (t !== Terrain.Sky && t !== Terrain.Island)
        || (t === Terrain.Sky && !spot.allow.sky)
        || (t === Terrain.Island && !spot.allow.island)
        || (ground !== null && t !== ground)
      ) {
        return null;
      }

      ground = t;
    }
  }

  return { x: x - 1, y: y - 1, old: null };
}

/** Whoever was sent to a geyser goes to the one that took its place. */
function sendOn(world: World, from: number, to: number): void {
  for (const e of world.entities.values()) {
    if (
      (e.kind === 'transport' || e.kind === 'priest')
      && e.target === from
      && (e.goal === 'collect' || e.goal === 'home')
    ) {
      e.target = to;
    }
  }
}

/** A geyser on the first spot found in `tries`; false when none is. A geyser in the sky gets its
 * islet. */
function spawn(world: World, rect: Rect, state: { s: number }, spot: Spot, tries: number): boolean {
  for (let i = 0; i < tries; i++) {
    const at = trySpot(world, rect, state, spot);

    if (!at) {
      continue;
    }

    if (at.old) {
      world.occupant[world.at(at.x, at.y)] = 0;
      world.entities.delete(at.old.id);
    }

    const sky = world.terrain[world.at(at.x - 1, at.y - 1)] === Terrain.Sky;
    const g = world.addGeyser(at.x, at.y, world.geyserStock, sky);

    if (at.old) {
      sendOn(world, at.old.id, g.id);
    }

    world.emit({ what: 'geyser', who: 0, data: { id: g.id } });
    return true;
  }

  return false;
}

/** One geyser in a zone, charged to the zone's pool (FUN_004a9630). Each zone searches from the
 * same seed every time. */
function spawnInZone(world: World, z: number, spot: Spot): void {
  const { field } = world.geysers;
  const rect = z === 0 ? field : zoneOf(field, z);

  if (spawn(world, rect, { s: ZONE_SEED }, spot, ZONE_TRIES)) {
    world.geysers.pool[z]! -= world.geyserStock;
  }
}

/**
 * `count` geysers in pairs of point-symmetric zones, each pair drawn by the Storm Power the two
 * hold, while the pools hold two geysers' worth; then one more in a zone holding more than any
 * other (FUN_004a9be0).
 */
function spawnBalanced(world: World, count: number, spot: Spot): void {
  const pool = world.geysers.pool;
  let left = count;

  for (let tries = PAIR_TRIES; left > 0 && tries > 0; tries--) {
    const total = pool.reduce((sum, p) => sum + p, 0);

    if (total < 2 * world.geyserStock) {
      continue;
    }

    let r = world.rng.int(total);

    for (let i = 1; i <= ZONES; i++) {
      const j = ZONES + 1 - i;

      if (pool[i]! > 0 && pool[j]! > 0) {
        const w = pool[i]! + pool[j]!;

        if (r <= w) {
          spawnInZone(world, i, spot);
          spawnInZone(world, j, spot);
          left -= 2;
          break;
        }

        r -= w;
      }
    }
  }

  let best = 0;
  let gap = 0;

  for (let z = 0; z <= ZONES; z++) {
    if (pool[best]! <= pool[z]!) {
      gap = pool[z]! - pool[best]!;
      best = z;
    }
  }

  if (gap > 0 && pool[best]! > 0) {
    spawnInZone(world, best, spot);
  }
}

/** Each home island's bounds, widened by `margin`. */
function homes(world: World, margin: number): Rect[] {
  const rects: Rect[] = [];

  for (const id of world.players.keys()) {
    const cells = homeIsland(world, id);

    if (cells.size === 0) {
      continue;
    }

    const xs = [...cells].map((c) => c % W);
    const ys = [...cells].map((c) => Math.floor(c / W));
    rects.push({
      x0: Math.min(...xs) - margin,
      y0: Math.min(...ys) - margin,
      x1: Math.max(...xs) + margin,
      y1: Math.max(...ys) + margin,
    });
  }

  return rects;
}

/** Where the geysers of the battle do not go: by the homes, which in a Duel are so close together
 * that only their own rim is kept clear (FUN_004aa9f0). */
const clearOfHomes = (world: World): Rect[] =>
  homes(world, HOME_MARGIN + (world.geysers.duel ? 0 : HOME_CLEARANCE));

/** The geysers of the homes: three in the sky round each, all from the one seed (FUN_004a9d90). */
function homeGeysers(world: World, seed: { s: number }): void {
  for (const [i, home] of homes(world, HOME_MARGIN).entries()) {
    const count = i < LOW_PLAYERS ? HOME_GEYSERS : HOME_GEYSERS_HIGH;

    for (let k = 0; k < count; k++) {
      spawn(world, home, seed, { allow: { island: false, sky: true }, avoid: [] }, SPOT_TRIES);
    }
  }
}

/** Bridge was laid. The first tutorial brings the geysers up once its pupil has laid enough of it
 * (FUN_004f94d0, step C: `more than 18 made`). */
export function bridgeLaid(world: World, cells: number): void {
  const g = world.geysers;

  if (g.due > 0) {
    g.due = Math.max(0, g.due - cells);

    if (g.due === 0) {
      homeGeysers(world, { s: ZONE_SEED });
    }
  }
}

/**
 * The geysers of a battle's start (FUN_004a9e70): three by each home, in the sky round it; then,
 * Balanced, a quarter of `N` on islands and half of it in the sky, all clear of the homes, and the
 * Storm Power of another half of `N` kept in the pool for the battle. Other placements put half of
 * `N` anywhere and the rest in the sky.
 */
export function startGeysers(
  world: World,
  options: { placement: GeyserPlacement; interval: number; respawn: number; start: number },
): void {
  const g = world.geysers;
  const players = world.players.size;
  const { x0, y0, x1, y1 } = g.field;
  const pad = (x1 - x0 + y1 - y0) / (2 * CHUNK) - PAD_BASE;
  g.placement = options.placement;
  g.interval = options.interval;
  g.respawn = options.respawn;

  const seed = { s: ZONE_SEED };
  homeGeysers(world, seed);
  const avoid = clearOfHomes(world);
  const money = world.geyserStock;

  if (g.placement !== 'balanced') {
    // biome-ignore lint/style/noMagicNumbers: pad × 0.25 × (12 − n) × n
    const n = Math.trunc(Math.fround(options.start) * pad * 0.25 * (12 - players) * players);
    // biome-ignore lint/style/noMagicNumbers: a third
    g.floor = Math.trunc(n / 3);
    const half = Math.trunc(n / 2);

    for (let k = 0; k < n; k++) {
      const sky = { island: k < half, sky: true };
      spawn(world, g.field, seed, { allow: sky, avoid }, SPOT_TRIES);
    }

    return;
  }

  // biome-ignore lint/style/noMagicNumbers: 4 × (pad + n) − 8
  const n = Math.trunc(Math.fround(options.start) * (4 * (pad + players) - 8));
  // biome-ignore lint/style/noMagicNumbers: a quarter
  const quarter = Math.trunc(n / 4);
  const half = Math.trunc(n / 2);
  g.pool[0] = money * (quarter + half);
  distribute(g);
  spawnBalanced(world, quarter, { allow: { island: true, sky: false }, avoid });
  spawnBalanced(world, quarter + half, { allow: { island: false, sky: true }, avoid });
  g.pool[0]! += money * half;
  distribute(g);
}

/** One tick of the machinery (FUN_004aa060): every Geyser Interval, from the first tick on. */
export function tickGeysers(world: World): void {
  const g = world.geysers;

  if (world.tick < g.next || g.interval === 0) {
    return;
  }

  g.next = world.tick + g.interval * TPS;
  const money = world.geyserStock;
  const anywhere = { allow: { island: true, sky: true }, avoid: [] as Rect[] };

  if (g.placement === 'balanced') {
    // In a Duel the homes are kept clear all through the battle (0x4aa384).
    spawnBalanced(world, 1, { ...anywhere, avoid: g.duel ? clearOfHomes(world) : [] });
    return;
  }

  const state = { s: g.seed || BATTLE_SEED };
  const make = (rect: Rect, spot: Spot) => {
    if (spawn(world, rect, state, spot, SPOT_TRIES)) {
      g.loose = Math.max(0, g.loose - money);
    }

    g.seed = state.s;
  };

  if (g.placement === 'timed') {
    // Whether the pool holds anything or not, but never by the homes.
    make(g.field, { ...anywhere, avoid: clearOfHomes(world) });
  } else if (g.placement === 'synced' && g.loose >= ZONES * money) {
    // The pool waits till it holds a geyser for every zone.
    for (let z = 1; z <= ZONES; z++) {
      make(zoneOf(g.field, z), anywhere);
    }
  } else if (g.placement === 'traditional' && (money < g.loose || g.made < g.floor)) {
    make(g.field, anywhere);
  }
}
