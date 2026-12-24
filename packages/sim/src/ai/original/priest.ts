/**
 * The Priest of the original's computer: what he builds, where, and what he does between.
 */
import { ALTAR, GOLEM } from '../../unit-types.js';
import { atAltar, captiveOf } from '../../rules/ritual.js';
import { BUILD_SECONDS, TPS, type Building, type Priest } from '../../state.js';
import type { WorldView } from '../../view.js';
import { beside, wellFor } from './carriers.js';
import type { Cell } from './memory.js';
import {
  TRANSPORTS,
  missingWorkshops,
  islandAbout,
  middle,
  seat,
  square,
  type Turn,
  type View,
  type Known,
} from './turn.js';

/** Seconds its Priest rests after he has laid a building (FUN_0040d840). */
const PRIEST_RESTS = 10;

/** Storm Power below which the Priest sees to the crystals first. */
const PRIEST_STORM = 600;

/** The tick its Priest laid the building he laid last, if it is one not seen before: his walk to it
 * costs no move, the laying does (FUN_0040d840). */
export function priestBegan(turn: Turn): number | null {
  const { world, me, mind } = turn;
  const work = BUILD_SECONDS * TPS;
  const fresh = world
    .buildingsOf(me)
    .find((b) => b.rising > 0 && b.rising < work && b.id !== mind.begun && isPriestBuilt(world, b));

  if (!fresh) {
    return null;
  }

  const at = world.tick - (work - fresh.rising);
  mind.begun = fresh.id;
  mind.priestFrom = at + PRIEST_RESTS * TPS;
  return at;
}

function isPriestBuilt(world: WorldView, b: View<Building>): boolean {
  return ['Energy', 'Production', 'Altar'].includes(world.def(b.type).cls);
}

/* -------------------------------------------------------------------- Priest */

/** The Priest: hurt he goes home; a captive on the Altar he goes to sacrifice; else he builds what
 * is wanted, or fetches crystals while transports are few, or goes home (FUN_0040d840). */
export function priestTurn(turn: Turn): void {
  const { world, me, options, mind } = turn;
  const priest = world.priestOf(me);

  if (priest?.state !== 'normal' || priest.goal !== 'idle' || priest.path.length > 0) {
    return;
  }

  if (priest.hp < priest.hpMax) {
    goHome(turn, priest);
    return;
  }

  if (world.tick < mind.priestFrom) {
    return;
  }

  const altar = world.buildingsOf(me).find((b) => b.type === ALTAR && b.rising === 0);

  // With an Altar he is by it: for the Sacrifice, or else before he builds anything.
  if (altar && options.sacrifice !== false) {
    const near = atAltar(priest.x, priest.y, altar);

    if (!near || captiveOf(world, altar.id)) {
      toAltar(turn, priest, altar);
      return;
    }
  }

  const wanted = priestBuilds(turn);

  if (wanted && !(turn.temple && !turn.enoughTransports && turn.storm < PRIEST_STORM)) {
    const site = siteFor(turn, wanted, priest);

    if (site) {
      turn.commands.push({ t: 'build', player: me, type: wanted.id, ...site });
      turn.say(`its Priest builds a ${wanted.name}`);
      return;
    }
  }

  // He too waits with the crystal in hand for the order to bring it home.
  if (world.entities.get(priest.carrying ?? -1)?.kind === 'crystal') {
    const { x, y } = beside(turn, priest) ?? priest;
    turn.commands.push({ t: 'movePriest', player: me, x, y });
    return;
  }

  if (!turn.enoughTransports && options.priestCollects !== false && options.collect !== false) {
    const geyser = turn.temple && priest.carrying === null ? wellFor(turn, priest) : undefined;

    if (geyser) {
      turn.commands.push({ t: 'collect', player: me, transport: priest.id, geyser: geyser.id });
      return;
    }
  }

  goHome(turn, priest);
}

function goHome(turn: Turn, priest: View<Priest>): void {
  const spot = beside(turn, priest);

  if (spot) {
    turn.commands.push({ t: 'movePriest', player: turn.me, ...spot });
  }
}

/** Up to the Altar with a captive on it; there he goes from rune to rune by himself. */
function toAltar(turn: Turn, priest: View<Priest>, altar: View<Building>): void {
  const { world } = turn;
  const end = atAltar(priest.x, priest.y, altar)
    ? undefined
    : world
        .wayOf(priest, ([x, y]) => atAltar(x, y, altar) && !world.occupant[world.at(x, y)])
        ?.at(-1);

  if (end) {
    turn.commands.push({ t: 'movePriest', player: turn.me, x: end[0], y: end[1] });
  }
}

/** What the Priest should raise (FUN_00409c30): an Altar once a transport of its has the enemy's
 * Priest, a Temple if it has none, or a Workshop that is missing. */
function priestBuilds(turn: Turn): Known | undefined {
  const { world, me, options } = turn;
  const buildings = world.buildingsOf(me);
  const altar = world.defs.get(ALTAR);

  // What he has begun is done first.
  if (buildings.some((b) => b.rising > 0 && b.builder !== null)) {
    return undefined;
  }

  if (
    altar
    && turn.storm >= altar.cost
    && turn.hisPriest?.state === 'carried'
    && turn.transports.some((t) => t.carrying === turn.hisPriest!.id)
    && !buildings.some((b) => b.type === ALTAR)
  ) {
    return altar;
  }

  if (!world.templeOf(me)) {
    const fury = turn.known.find((def) => def.group === 'battery')?.theme;
    const temple = fury ? world.defs.get(`${fury}temple`) : undefined;
    return temple && turn.storm >= temple.cost ? temple : undefined;
  }

  // First the price of the transports it is short of.
  const golem = world.defs.get(GOLEM)?.cost ?? 0;
  const short = Math.max(0, (options.transports ?? TRANSPORTS) - turn.transports.length);
  return missingWorkshops(world, me, turn.known).find(
    (def) => turn.storm >= def.cost && turn.storm >= short * golem,
  );
}

/** Of the places on the home island where it can be built, the one farthest from the enemy's
 * Temple (FUN_00406f00, in a mission). */
function siteFor(turn: Turn, def: Known, priest: View<Priest>): Cell | null {
  const { world, me } = turn;
  const home = islandAbout(world, turn.temple ?? priest);
  const from = turn.hisTemple ? middle(turn.hisTemple) : seat(world, turn.enemy);
  let best: Cell | null = null;
  let far = -1;

  for (let y = home.y0; y <= home.y1; y++) {
    for (let x = home.x0; x <= home.x1; x++) {
      const away = from ? square({ x, y }, from) : 0;

      if (away > far && world.canBuild({ player: me, type: def.id, x, y }) === null) {
        best = { x, y };
        far = away;
      }
    }
  }

  return best;
}
