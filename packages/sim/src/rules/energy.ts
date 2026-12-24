/**
 * The Energy of Temples and Generators: what a unit needs of it, what reaches a cell and who gives it.
 */
import { OUTPOST } from '../unit-types.js';
import type { Theme, UnitDef } from '../defs.js';
import type { Building } from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';

export function energy(world: WorldView, p: number): { own: number; total: number } {
  const pl = world.players.get(p);

  if (!pl) {
    throw new Error(`Unknown player ${p}`);
  }

  let own = 0;
  let other = 0;

  for (const b of world.buildingsOf(p)) {
    const d = world.def(b.type);
    let n = 0;

    if (b.rising > 0) {
      continue;
    }

    if (d.cls === 'Energy') {
      n = 2;
    } else if (d.group === 'battery') {
      n = 1;
    }

    if (!n) {
      continue;
    }

    if (d.theme === pl.theme || d.theme === 'sun') {
      own += n;
    } else {
      other += n;
    }
  }

  return { own, total: own + other };
}

/** The letter of a Fury's Energy; Sun's stands for any. */
const LETTERS: Record<Theme, string> = { wind: 'w', rain: 'r', thunder: 't', sun: 's' };
const ANY = 's';
/** "Temples now provide 2 themed mana" (DevLog 415); a computer's Temple 1 (FUN_00404e10). */
const TEMPLE_ENERGY = 2;
const AI_TEMPLE_ENERGY = 1;

/**
 * The Energy a unit needs, one letter an icon on its card (FUN_004c6250): of level 1 its Fury's,
 * of level 2 one more of any, of level 3 its Fury's twice and one of any. The Generators and the
 * Outpost need one of any (`mana = "s"`), and what has no group none.
 */
export function energyNeed(def: UnitDef): string {
  if (def.group === 'battery' || def.id === OUTPOST) {
    return ANY;
  }

  if (def.group === '' || def.theme === null || def.level <= 0) {
    return '';
  }

  const own = LETTERS[def.theme];

  if (def.level === 1) {
    return own;
  }

  return def.level === 2 ? own + ANY : own + own + ANY;
}

/** Whether the site has all the Energy the unit needs. */
export function hasEnergy(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): boolean {
  return energyIcons(world, player, def, x, y).every(({ lit }) => lit);
}

/** The Furies, in the order the original numbers their pictures. */
const FURIES: readonly Theme[] = ['wind', 'rain', 'thunder', 'sun'];

/**
 * The Energy icons of a unit at a site, each lit if Temples and Generators of the player and his
 * allies cover the site with it (FUN_0048f7c0, FUN_0048fab0). A Temple gives two of its Fury, a Generator one, the
 * Sun Generator one of Sun. A Fury's icon takes a source of that Fury; the "any" icon a Sun one
 * first, else any left. Nothing is used up: one source serves every unit. A source covers the
 * site when the distance between their middles is below the range, widened by half the
 * diagonal of the unit's footprint.
 */
export function energyIcons(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): { fury: Theme; lit: boolean }[] {
  const need = energyNeed(def);
  const sources = need ? energyAt(world, player, def, x, y) : [];

  return [...need].map((icon) => {
    const found = sources.indexOf(icon);
    const at = icon === ANY && found < 0 ? sources.length - 1 : found;

    if (at >= 0) {
      sources.splice(at, 1);
    }

    return { fury: FURIES.find((fury) => LETTERS[fury] === icon)!, lit: at >= 0 };
  });
}

/** The Energy that covers a unit at a site, one letter for each source that gives it. */
export function energyAt(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): string[] {
  return energySources(world, player, def, x, y).map((b) => LETTERS[world.def(b.type).theme!]);
}

/**
 * The Temples and Generators a unit at a site takes its Energy from, the nearest first and each as
 * many times as it gives any: as many as the unit needs, of whatever Fury (FUN_00490c80). A bolt
 * flies from each as the unit is laid.
 */
export function energyGivers(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): DeepReadonly<Building>[] {
  const far = (b: DeepReadonly<Building>) =>
    (b.x + b.fx / 2 - x - def.footX / 2) ** 2 + (b.y + b.fy / 2 - y - def.footY / 2) ** 2;
  return energySources(world, player, def, x, y)
    .sort((a, b) => far(a) - far(b))
    .slice(0, energyNeed(def).length);
}

/** Every source whose Energy covers a unit at a site, once for each letter it gives. */
function energySources(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): DeepReadonly<Building>[] {
  const reach = world.energyRange ** 2 + (def.footX * def.footX) / 2;
  const sources: DeepReadonly<Building>[] = [];

  for (const b of world.entities.values()) {
    if (b.kind !== 'building' || b.rising > 0 || !b.owner || world.hostile(player, b.owner)) {
      continue;
    }

    const source = world.def(b.type);
    const temple = world.players.get(b.owner)?.ai ? AI_TEMPLE_ENERGY : TEMPLE_ENERGY;
    const count = source.cls === 'Energy' ? temple : Number(source.group === 'battery');
    const dx = b.x + b.fx / 2 - (x + def.footX / 2);
    const dy = b.y + b.fy / 2 - (y + def.footY / 2);

    if (count && source.theme && dx * dx + dy * dy < reach) {
      sources.push(...Array.from({ length: count }, () => b));
    }
  }

  return sources;
}
