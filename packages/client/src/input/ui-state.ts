import {
  type DeepReadonly,
  type Entity,
  type Facing,
  type UnitDef,
  type WorldView,
  facesWhenLaid,
  footOf,
} from '@netstorm/sim';
import { overhead } from '../render/flight.js';
import { hiddenFrom } from '../render/presentation.js';

/** What a left click on the map does. */
export type Tool =
  | { kind: 'select' }
  /** The bridge piece in a slot of the hand. */
  | { kind: 'piece'; hand: number }
  | { kind: 'build'; type: string }
  | { kind: 'salvage' };

/** Client-only state of the local player's interface. Never part of the simulation or replay. */
export interface UiState {
  tool: Tool;
  /** Rotation of the bridge piece being placed, 0..3. */
  rot: number;
  /** Facing of the cannon being placed. */
  facing: Facing;
  selected: number | null;
  hover: { x: number; y: number };
  /** The player's last press was a finger's: there is no cursor to aim with, nor keys to turn by. */
  touch: boolean;
  paused: boolean;
  /** The battle is shared with other people, and nobody stops it. */
  online: boolean;
  /** What the shared battle is held up by, in words; nothing when it goes on. */
  holdup: string;
  /** Sound is off. */
  muted: boolean;
  /** The side whose eyes the screen looks through: its colours, panels and log. */
  viewer: number;
  /** The screen only looks on and gives no orders: the computer plays every side, or people do. */
  watching: boolean;
  /** It is people's battle that is watched, whether the line to it still holds or not. */
  spectator: boolean;
  /** The window of a Sacrifice's gift, open on the player's Altar until a tick. */
  gift: { altar: number; until: number } | null;
  /** The player's Rank, counted from 1. */
  rank: number;
  /** "Hide buildings so you can see behind them" (F2). */
  seeThrough: boolean;
  /** "Toggle island colors and unit flags" (F7): the flags in place of the coloured rims. */
  banners: boolean;
  /** Units a mission does not allow: they are left out of the windows. */
  denied: ReadonlySet<string>;
}

export function createUiState(viewer = 1): UiState {
  return {
    tool: { kind: 'select' },
    rot: 0,
    facing: 1,
    selected: null,
    hover: { x: 0, y: 0 },
    touch: false,
    paused: false,
    online: false,
    holdup: '',
    muted: false,
    viewer,
    watching: false,
    spectator: false,
    gift: null,
    rank: 1,
    seeThrough: false,
    banners: false,
    denied: new Set(),
  };
}

/** Classes that cannot be placed directly. Bases launch flyers and carriers cast spells.
 * See docs/game-rules.md. */
const NOT_PLACEABLE = new Set<string>([
  'Aerial Attack',
  'High Priest',
  'Spell',
  'Offensive Spell',
  'Offsensive Spell',
  'Defensive Spell',
  'Summons Spell',
  'World Event',
  'Source of Storm Power',
  'Bridge',
  '',
]);

export function placeable(def: Readonly<UnitDef>): boolean {
  return !NOT_PLACEABLE.has(def.cls) && def.footX > 0 && def.footY > 0;
}

/** Cannons are laid facing one of four directions. */
/** Units the player aims while laying them: cannons, the Crossbow and the Wind Tower. */
export function hasFacing(def: Readonly<UnitDef>): boolean {
  return facesWhenLaid(def);
}

/** Top-left cell of a footprint centred on the cursor. */
export function anchorFor(def: Readonly<UnitDef>, x: number, y: number): { x: number; y: number } {
  return { x: x - Math.floor((def.footX - 1) / 2), y: y - Math.floor((def.footY - 1) / 2) };
}

/** Whether a finger put down on a cell means what is held over `cells`: on one of them, or no
 * further beside than a finger is wide, `slack` cells. */
export function fingerOn(
  cells: readonly (readonly [number, number])[],
  { x, y }: { x: number; y: number },
  slack: { x: number; y: number },
): boolean {
  return cells.some(([cx, cy]) => Math.abs(cx - x) <= slack.x && Math.abs(cy - y) <= slack.y);
}

type View = DeepReadonly<Entity>;

/** The entity a click of `viewer` on a cell means: one standing on the cell, then anything next to
 * it. */
export function entityAt(world: WorldView, x: number, y: number, viewer: number): View | undefined {
  if (!world.inside(x, y)) {
    return undefined;
  }

  let near: View | undefined;
  let nearDistance = Infinity;

  for (const entity of world.entities.values()) {
    if (!isPickable(entity) || hiddenFrom(entity, viewer)) {
      continue;
    }

    // What is in the air is picked where it is seen, and it is over all that stands there.
    const seen = 'type' in entity ? overhead(entity, world.def(entity.type).speed) : null;
    const [east, south] = seen ?? [0, 0];
    const foot = entity.kind === 'transport' ? footOf(world.def(entity.type), entity) : entity;
    const distance = Math.max(
      foot.x + east - x,
      x - entity.x - east,
      foot.y + south - y,
      y - entity.y - south,
    );

    if (entity.kind !== 'building' && distance <= (seen ? 1 : 0)) {
      return entity;
    }

    if (entity.kind !== 'building' && distance <= 1 && distance < nearDistance) {
      near = entity;
      nearDistance = distance;
    }
  }

  const building = world.entities.get(world.occupant[world.at(x, y)] ?? 0);
  return building && !hiddenFrom(building, viewer) ? building : near;
}

/** What a finger put down on a cell means: what is there, else the nearest thing it covers, `slack`
 * cells to each side. */
export function entityUnderFinger(
  world: WorldView,
  { x, y }: { x: number; y: number },
  viewer: number,
  slack: { x: number; y: number },
): View | undefined {
  let found = entityAt(world, x, y, viewer);
  let nearest = Infinity;

  if (found) {
    return found;
  }

  for (let dy = -slack.y; dy <= slack.y; dy++) {
    for (let dx = -slack.x; dx <= slack.x; dx++) {
      // As far as it is on the screen: a cell is not as high as it is wide.
      const distance = Math.hypot(dx / slack.x, dy / slack.y);
      const entity = distance < nearest ? entityAt(world, x + dx, y + dy, viewer) : undefined;

      if (entity) {
        found = entity;
        nearest = distance;
      }
    }
  }

  return found;
}

function isPickable(entity: View): boolean {
  if (entity.kind === 'crystal') {
    return entity.carriedBy === null;
  }

  return entity.kind !== 'priest' || entity.state !== 'carried';
}
