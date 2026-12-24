/**
 * Spells of the computer: prayed for, fetched from an Obelisk and cast where they are worth most.
 */
import { flies, type UnitDef } from '../../defs.js';
import { prayable } from '../../rules/spells.js';
import { W, DIRS, type Transport, type Priest } from '../../state.js';
import type { WorldView } from '../../view.js';
import { airWays, airTrip, airLeg } from '../airways.js';
import { prayerFor, hasUse, stillAbout, worthCasting, castingSpot } from '../spells.js';
import { airGrid, walksFrom } from './ground.js';
import type { View, Move } from './move.js';
import { onFeet, priestBusy } from './sides.js';

/** A transport, or the Priest, that may hold and cast a Spell. */
type Caster = View<Transport> | View<Priest>;

/**
 * In multiplayer the Priest prays for a Spell when he has nothing else to do (the original's prayer
 * menu, FUN_004bdf20) and keeps it for enemies that come near him: the Devastation, or with
 * Spells = Prayer whichever suits.
 * Invented when: only with no building to raise and no ritual.
 */
export function prayForSpell(world: WorldView, move: Move): void {
  const p = world.priestOf(move.me);
  const offered = prayable(world);

  if (
    !p
    || offered.length === 0
    || !onFeet(world, p)
    || p.praying > 0
    || p.casting > 0
    || p.spell !== null
    || p.path.length > 0
    || p.goal !== 'idle'
    || move.ritual
    || priestBusy(world, move)
    || move.commands.some((c) => c.t === 'movePriest' || ('transport' in c && c.transport === p.id))
  ) {
    return;
  }

  const spell = prayerFor(world, move.me, p, offered, move.budget);

  if (spell !== null) {
    move.commands.push({ t: 'pray', player: move.me, spell });
  }
}

/** Steps to the spot from which on the price of a carried Spell is kept back (invented). */
const SPELL_SAVING_STEPS = 30;

/** Cast each Spell that is worth its price: the Priest his where he stands, a transport where it
 * is worth most, once it has walked or flown there. */
export function castSpells(world: WorldView, move: Move, transports: View<Transport>[]): void {
  const priest = world.priestOf(move.me);
  // The Priest casts what he prayed for like a transport, standing on his feet; not on his way to
  // raise something, since a Spell breaks the bridge under him and the Temple is never built.
  const mayCast = priest?.state === 'normal' && priest.praying === 0 && !priestBusy(world, move);
  const casters: Caster[] = mayCast ? [...transports, priest] : transports;

  for (const t of casters) {
    const def = t.spell !== null && hasUse(t.spell) ? world.def(t.spell) : undefined;

    if (
      !def
      || t.casting > 0
      || t.paralyzed > 0
      || def.cost > move.budget
      || stillAbout(world, move.me, def.id)
    ) {
      continue;
    }

    if (t.kind === 'priest') {
      if (worthCasting(world, move.me, t, def)) {
        move.budget -= def.cost;
        move.commands.push({ t: 'castSpell', player: move.me, transport: t.id });
      }

      continue;
    }

    const spot = spellSpot(world, move, t, def);

    if (!spot) {
      continue;
    }

    // The price is kept back only once the bearer is nearly there.
    move.budget -= spot.steps <= SPELL_SAVING_STEPS ? def.cost : 0;

    if (spot.x === t.x && spot.y === t.y) {
      move.commands.push({ t: 'castSpell', player: move.me, transport: t.id });
    } else {
      send(world, move, t, spot);
    }
  }
}

/** Where a transport with empty hands takes its Spell; null if nowhere it would live to cast it. */
function spellSpot(
  world: WorldView,
  move: Move,
  t: View<Transport>,
  def: Readonly<UnitDef>,
): { x: number; y: number; steps: number } | null {
  if (t.carrying !== null) {
    return null;
  }

  const { speed } = world.def(t.type);

  if (flies(world.def(t.type))) {
    const grid = airGrid(world, move);
    const ways = airWays(grid, t);
    return castingSpot(world, move.me, t, def, (i) => {
      const { time, harm } = airTrip(ways, { x: i % W, y: (i / W) | 0 }, speed);
      const free = !world.occupant[i];
      return free && harm + grid[i]! * def.castTime < t.hp ? time * speed : -1;
    });
  }

  const { steps, fire } = walksFrom(world, move, [t]);
  return castingSpot(world, move.me, t, def, (i) => {
    const harm = fire[i]! / speed + move.threat[i]! * def.castTime;
    return harm < t.hp ? steps[i]! : -1;
  });
}

/** Send a transport to a cell, a flyer by the best way there, unless it is on its way already. */
function send(
  world: WorldView,
  move: Move,
  t: View<Transport>,
  to: { x: number; y: number },
): void {
  const { x, y } = flies(world.def(t.type)) ? airLeg(airWays(airGrid(world, move), to), t) : to;
  const end = t.path.at(-1);

  if (t.goal !== 'idle' || end?.[0] !== x || end[1] !== y) {
    move.commands.push({ t: 'moveTransport', player: move.me, transport: t.id, x, y });
  }
}

/** Send the nearest transport with empty hands that lives to be there to an Obelisk, while none of
 * them has a Spell. */
export function fetchSpell(world: WorldView, move: Move, transports: View<Transport>[]): void {
  const free = transports.filter(
    (t) => t.carrying === null && (t.goal === 'idle' || t.goal === 'collect'),
  );

  if (free.length === 0 || transports.some((t) => t.spell !== null || t.goal === 'obelisk')) {
    return;
  }

  let best: { t: View<Transport>; obelisk: number; time: number } | null = null;

  for (const o of world.entities.values()) {
    if (o.kind !== 'obelisk' || !hasUse(o.spell)) {
      continue;
    }

    const beside = DIRS.map(([dx, dy]) => ({ x: o.x + dx, y: o.y + dy }));
    const { steps, fire } = walksFrom(world, move, beside);
    const air = free.some((t) => flies(world.def(t.type)))
      ? airWays(airGrid(world, move), o)
      : null;

    for (const t of free) {
      const { speed } = world.def(t.type);
      const i = world.at(t.x, t.y);
      const trip = flies(world.def(t.type))
        ? airTrip(air!, t, speed)
        : { time: steps[i]! / speed, harm: fire[i]! / speed };

      if (trip.time >= 0 && trip.harm < t.hp && (!best || trip.time < best.time)) {
        best = { t, obelisk: o.id, time: trip.time };
      }
    }
  }

  if (best) {
    const { t, obelisk } = best;
    move.commands.push({ t: 'takeSpell', player: move.me, transport: t.id, obelisk });
  }
}
