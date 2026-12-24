import { WHIRLIGIG } from '@netstorm/sim';
import {
  fuelOf,
  TPS,
  type DeepReadonly,
  type Entity,
  type Flyer,
  type WorldView,
} from '@netstorm/sim';
import { healthBar, type Bar } from './selection-marks.js';

/**
 * The bars over the selected unit, the lowest first: its hit points, which over a site grow with
 * the work, and the clocks that run for it (FUN_004c2f30 of netstorm.game 10.82, 0x4c3553 to
 * 0x4c3cb5). Each clock shows what is left. Colours are entries of the palette, GIFCLOUD.COL.
 */
const COLOR = {
  geyser: 0x9b9b92,
  prayer: 0xa0972b,
  casting: 0x7f71b6,
  empty: 0x7d2f28,
  invisible: 0xffffff,
  paralyzed: 0xff0000,
} as const;
/** The time a flyer has left in the air: each type has a colour of its own. */
const FUEL: Readonly<Record<string, number>> = {
  sunflyer: 0xe2b952,
  rainflyer: 0x79aaa6,
  windflyer: 0x9c472a,
};
/** A Whirligig out of fuel flashes the whole bar: the last three eighths of every second. */
const EIGHTHS = 8;
const DARK_EIGHTHS = 5;

function fuelBar(world: WorldView, flyer: DeepReadonly<Flyer>, tick: number): Bar {
  const share = fuelOf(flyer, world.def(flyer.type));

  if (share > 0 || flyer.type !== WHIRLIGIG) {
    return { color: FUEL[flyer.type]!, share };
  }

  const eighth = Math.floor((tick * EIGHTHS) / TPS) % EIGHTHS;
  return { color: COLOR.empty, share: eighth >= DARK_EIGHTHS ? 1 : 0 };
}

export function barsOf(world: WorldView, entity: DeepReadonly<Entity>, tick: number): Bar[] {
  const bars: Bar[] = [];
  /** A clock of `ticks` that runs for as long as this Spell says. */
  const clock = (color: number, ticks: number, spell: string, time: 'castTime' | 'effectTime') => {
    if (ticks > 0) {
      bars.push({ color, share: ticks / (world.def(spell)[time] * TPS) });
    }
  };

  // A geyser that has run dry has nothing over it (`?`).
  if (entity.kind === 'geyser' && entity.stock > 0) {
    bars.push({ color: COLOR.geyser, share: entity.stock / world.geyserStock });
  }

  const forming = entity.kind === 'transport' && entity.rising > 0;

  if ('hp' in entity && !forming && !(entity.kind === 'building' && entity.regrow > 0)) {
    bars.push(healthBar(entity.hp / entity.hpMax));
  }

  if (entity.kind === 'priest' && entity.prayer !== null && entity.praying > 0) {
    const whole = world.def(entity.prayer).prayTime * TPS;
    bars.push({ color: COLOR.prayer, share: entity.praying / whole });
  }

  if ('casting' in entity && entity.spell !== null) {
    clock(COLOR.casting, entity.casting, entity.spell, 'castTime');
  }

  if (entity.kind === 'flyer') {
    bars.push(fuelBar(world, entity, tick));
  }

  if ('invisible' in entity) {
    clock(COLOR.invisible, entity.invisible, 'bombinvisible', 'effectTime');
  }

  if ('paralyzed' in entity) {
    clock(COLOR.paralyzed, entity.paralyzed, 'bombparalyze', 'effectTime');
  }

  return bars;
}
