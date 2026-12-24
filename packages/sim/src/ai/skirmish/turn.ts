import type { Command } from '../../commands.js';
import { flies } from '../../defs.js';
import { holdsCaptive } from '../../rules/capture.js';
import { handSize } from '../../rules/economy.js';
import { TPS, type Transport } from '../../state.js';
import type { WorldView } from '../../view.js';
import { wantedTransports, hoarding } from '../economy.js';
import { defendScore, ALARM_DISTANCE, pushing } from '../goals.js';
import { remember, type AiMemory } from '../memory.js';
import { DIFFICULTY, CAMPAIGN, type AiOptions, type AiExplain, type AiParams } from '../params.js';
import { threatMap } from '../threat.js';
import {
  keepGround,
  raiseTemple,
  salvageWrecks,
  equip,
  buildAltar,
  clearForAltar,
  buildOutpost,
} from './base.js';
import {
  crystalsIn,
  catchSeconds,
  CATCH_SECONDS,
  knowsWings,
  buyCatcher,
  makeWings,
  NO_WAY_BACK,
  fundCapture,
  guardAltar,
  capture,
  wardSpot,
} from './capture.js';
import { fetchSpell, castSpells, prayForSpell } from './casting.js';
import { sense, freePriest, defendGround, breach, roadTo, clearWay } from './defence.js';
import {
  walkableFrom,
  reachableGeysers,
  ownBounds,
  within,
  waysTo,
  stuck,
  geysersFor,
  nearRect,
  farRect,
} from './ground.js';
import {
  noticed,
  describeCommand,
  ALTAR,
  describeTarget,
  SEARCH_RADIUS,
  UNIT_RADIUS,
  ALTAR_RADIUS,
  type Move,
  type Target,
  type Head,
  type Mark,
} from './move.js';
import { slotPiece, pieceToHisFeet, SLOT_HEADS, bestPiece, drop, dumpPiece } from './pieces.js';
import { anyFit, carryEnergy, covers, bestUnit, barrier } from './placing.js';
import {
  enemyGuns,
  owned,
  homeOf,
  knownShooters,
  captiveComing,
  enemyPriest,
  groundDps,
  onFeet,
  priestBusy,
  enemyTemples,
  enemyMarks,
  centre,
  enemyTempleAt,
} from './sides.js';
import { reachField, skyField, bridgeHeads, ARRIVED, headsNear } from './sky.js';
import { bridgeTargets } from './targets.js';
import { newTransport, transportKinds, collect, priestCollect } from './transports.js';

/** Shooters the AI keeps while it still expands toward geysers (invented). */
const DEFENCE_SHOOTERS = 3;

/** Geysers with stock on own ground after which the AI bridges toward the enemy (invented). */
const ENOUGH_GEYSERS = 3;
/** Storm Power at which the AI attacks even with fewer geysers (invented). */
const ATTACK_STORM = 4000;

export function aiMoveOn(
  world: WorldView,
  options: AiOptions,
  memory: AiMemory | undefined,
  explain: AiExplain | undefined,
): Command[] {
  const me = options.player;
  const player = world.players.get(me);

  if (!player || world.winner !== null) {
    return [];
  }

  // The level's knobs, turned down where the mission denies an ability.
  const params: Readonly<AiParams> = {
    ...(options.difficulty ? DIFFICULTY[options.difficulty] : CAMPAIGN),
    ...(options.concentrate === false ? { concentrate: 1 } : {}),
    ...(options.encircle === false ? { bridgeHeads: 1 } : {}),
  };
  const captures = params.captures && options.capture !== false;
  // Against a player only the highest ranks raise an Altar: the others hold his Priest and no more.
  const sacrifices =
    params.sacrifices
    || ![...world.players.values()].some((p) => p.alive && !p.ai && world.hostile(p.id, me));
  const seen = noticed(world, memory, params.reactionMoves * params.moveSeconds);
  // The commands of one move are checked against the same world, so this move's own spending and
  // cells are tracked here: later commands must not count on Storm Power or ground already used.
  const move: Move = {
    me,
    budget: player.storm,
    planned: new Set(),
    kept: new Set(),
    altarGround: new Set(),
    laid: new Set(),
    commands: [],
    threat: threatMap(world, me, seen),
    seen,
    weight: params.threatWeight,
    ritual: false,
    params,
    guns: enemyGuns(world, me, seen),
    actions: 0,
    energized: false,
    usedHands: new Set(),
  };

  keepGround(world, move, captures && sacrifices);

  const transports = owned<Transport>(world, me, 'transport');
  // Ground the transports can walk to now; joining anything else is what a bridge is for.
  const home = homeOf(world, me);
  const reached = home ? walkableFrom(world, me, home) : null;
  const geysers = home && reached ? reachableGeysers(world, me, home, reached) : [];
  const bounds = ownBounds(world, me);
  const pressure = sense(world, move, memory, bounds);
  const defend = defendScore(pressure);
  const prices = knownShooters(world, me).map((def) => def.cost);
  const cheapest = prices.length ? Math.min(...prices) : 0;
  let told = 0;
  /** Tell the commands chosen since the last call, each with why it was chosen. */
  const because = (why: string) => {
    for (const command of explain ? move.commands.slice(told) : []) {
      explain!(`  ${why} → ${describeCommand(command)}`);
    }

    told = move.commands.length;
  };
  explain?.(
    `[${(world.tick / TPS).toFixed(1)}s] side ${me} (${params.moveSeconds}s moves): `
      + `Storm Power ${player.storm}; `
      + `defence wanted ${defend.toFixed(2)} (under fire: ${pressure.fired}, `
      + `losses: ${pressure.losses}, enemy ground ${pressure.approach ?? 'none'} cells near of `
      + `${ALARM_DISTANCE}); geysers reached: ${geysers.length}; transports: ${transports.length}`,
  );
  // With a captive chained on the own Altar, or carried toward it, the Priest is for the ritual
  // alone: nothing is raised by him meanwhile, nor does he go collecting.
  move.ritual = captiveComing(world, me);
  const captive = captures ? enemyPriest(world, me, 'down') : undefined;
  const onFoot = captive !== undefined && reached !== null && within(world, reached, captive);
  const ways = captive ? waysTo(world, move, captive) : null;
  const soonest =
    captive && ways
      ? transports
          .filter((t) => crystalsIn(world, t) !== null)
          .reduce((least, t) => Math.min(least, catchSeconds(world, t, captive, ways)), Infinity)
      : 0;
  // The arm to his island is hundreds of cells long, a walk of minutes: a transport is bought by
  // him then, and one that flies above all, which needs no way to him and none back.
  const wantsCatcher = soonest > CATCH_SECONDS && options.collect !== false;
  const wings = transports.some((t) => flies(world.def(t.type)));
  const catchable =
    captive !== undefined && (onFoot || wings || (wantsCatcher && knowsWings(world, me)));
  /** Storm Power kept by this move for the next ones. */
  let saving = 0;
  /** What a transport for the capture costs, while there is none and one can be had. */
  let catchFare = 0;
  let fareHeld = 0;
  /** The Workshop that gets a slot or its unit in this move for the capture. */
  let shop: number | null = null;

  // The capture is the game: its transport comes before all else, a lost Temple too, and its price
  // is saved until there is enough.
  if (captive && ways && wantsCatcher) {
    catchFare = buyCatcher(world, move, captive, ways, soonest);
    because('an enemy Priest is down and every transport far from him: one is bought by him');

    if (!wings) {
      const made = makeWings(world, move);
      because('no Workshop makes a transport that flies to fetch him with: one shall');
      shop = made.shop;
      catchFare = Math.max(catchFare, made.fare);
    }

    fareHeld = Math.min(move.budget, catchFare);
    saving += fareHeld;
    move.budget -= fareHeld;
    explain?.(`  ${fareHeld} kept toward a transport to fetch the enemy Priest with`);
  }

  raiseTemple(world, move, memory);
  because('the Temple is lost: the Priest raises another, and its price is saved until then');
  // An enemy Priest down where a transport can get to him and no Altar to take him to: its price
  // is held from everything but a defence under fire, the defence reserve too, until the Altar
  // takes it.
  // Or he is already in the hands of one of its transports, which only waits for an Altar.
  const held = [...world.entities.values()].some(
    (e) => e.kind === 'transport' && e.owner === me && holdsCaptive(world, e),
  );
  const altar = world.defs.get(ALTAR);
  const altarCost =
    sacrifices
    && (catchable || held)
    && altar
    && !world.buildingsOf(me).some((b) => b.type === ALTAR)
      ? altar.cost
      : 0;
  let altarHeld = 0;
  const holdAltar = () => {
    const more = Math.min(move.budget, altarCost - altarHeld);
    altarHeld += more;
    move.budget -= more;
  };

  if (!pressure.fired) {
    holdAltar();
  }

  // Storm Power for a defence is held back from everything else, until a defence is called for.
  let reserve = defend === 0 ? Math.min(move.budget, params.reserveShooters * cheapest) : 0;
  move.budget -= reserve;
  explain?.(`  ${reserve} held back for a defence`);

  const rescue = Math.min(move.budget, freePriest(world, move, memory, bounds, reached));
  because('the own Priest lies under enemy guns: guns that reach the ones on him');
  saving += rescue;
  move.budget -= rescue;

  if (defend > 0) {
    defendGround(world, move, pressure, bounds);
    because(`defence (wanted ${defend.toFixed(2)}): a gun where the enemy presses`);
  }

  if (memory && params.breaches) {
    breach(world, move, memory, pressure, bounds, reached);
    because('an enemy bridge comes near: a cheap unit beside it, salvaged for its blast');
  }

  // Without a transport the side earns only by its Priest's walks: the first one comes before
  // everything but a defence, with nothing kept back, not even the reserve for a defence, and its
  // price is saved until it can be paid.
  // One whose way home fell behind it earns nothing either.
  const working = transports.filter((t) => !stuck(world, me, t, reached)).length;
  const firstTransport = options.collect !== false && working === 0;

  if (firstTransport) {
    const before = move.commands.length;
    move.budget += reserve;
    newTransport(world, move, geysers.length === 0, 0);
    because('no transport yet: the first is bought before anything but a defence');
    reserve = Math.min(move.budget, reserve);
    move.budget -= reserve;

    if (move.commands.length === before) {
      const fares = transportKinds(world, me).map((def) => def.cost);
      const kept = fares.length ? Math.min(move.budget, Math.min(...fares)) : 0;
      saving += kept;
      move.budget -= kept;
      explain?.(`  no transport yet: ${kept} kept toward the first`);
    }
  }

  // Nobody would live to carry him off, nor can one be bought that would.
  // After the first transport: a side that earns nothing lays a gun a minute, and he outlasts them.
  if (captive && ways && soonest >= NO_WAY_BACK && catchFare === 0) {
    const road = roadTo(world, me, transports, captive);
    const fare = Math.min(
      move.budget,
      clearWay(world, move, memory, bounds, reached, captive, road),
    );
    because('an enemy Priest is down and no carrier would live: guns for those that would kill it');
    saving += fare;
    move.budget -= fare;
  }

  if (memory) {
    salvageWrecks(world, move, memory, params.wreckChance);
    because('a unit about to fall: salvaged before the enemy has it');
  }

  if (options.collect !== false) {
    collect(world, move, transports, geysers, options.avoidDanger !== false);
    because('an idle transport: to a loose crystal, or the geyser fewest transports work');
  }

  // Transports for the geysers in reach, on foot or in the air, unless the mission says how many:
  // before Workshops and guns, because every transport short is 200 Storm Power a trip not earned,
  // and nothing is kept back for them but the defence reserve.
  const mined = transports.some((t) => flies(world.def(t.type)))
    ? geysersFor(world, me).length
    : geysers.length;
  const wanted = options.transports ?? wantedTransports(mined, params.maxTransports);

  if (options.collect !== false && !firstTransport && working < wanted) {
    newTransport(world, move, geysers.length === 0, 0);
    because(`${working} transports, ${wanted} wanted for ${mined} geysers`);
  }

  // A captive to be had and no transport by him to carry him or no Altar to take him to, nor the
  // Storm Power for them: what stands out of the fight is salvaged for it, since the capture is the
  // game. With the Temple lost, its price is what is salvaged for.
  if (catchable && home) {
    if (catchFare + altarCost > move.budget + fareHeld + altarHeld) {
      fundCapture(world, move);
      because('an enemy Priest is down and no transport or Altar for him: salvaged for the fare');
    }

    holdAltar();
  }

  guardAltar(world, move);
  because('a captive on the Altar: guns kept about it');

  fetchSpell(world, move, transports);
  because('a Spell on an Obelisk in reach: a transport fetches it');
  castSpells(world, move, transports);
  because('a carried Spell is worth its price: cast, or taken to where it is worth most');
  equip(world, move, geysers.length === 0 || (captures && (memory?.pushing ?? false)), shop);
  because('Workshops: a Workshop for a Fury it knows, filled slots, an Upgrade');
  // Toward the enemy once the economy is up, and the AI's guns outweigh his for the level.
  const ownDps = world.buildingsOf(me).reduce((sum, b) => sum + groundDps(world.def(b.type)), 0);
  const enemyDps = move.guns.reduce((sum, b) => sum + groundDps(world.def(b.type)), 0);
  const attack =
    (geysers.length >= (options.geysers ?? ENOUGH_GEYSERS) || player.storm >= ATTACK_STORM)
    && pushing(ownDps, enemyDps, params.pushRatio, memory?.pushing ?? false);

  if (memory) {
    memory.pushing = attack;
  }

  explain?.(
    `  push for the enemy: ${attack} (geysers ${geysers.length} of `
      + `${options.geysers ?? ENOUGH_GEYSERS} or Storm Power ${ATTACK_STORM}; ground guns `
      + `${ownDps.toFixed(1)} against his ${enemyDps.toFixed(1)}, ${params.pushRatio}× wanted)`,
  );

  // The Altar is for a captive alone: it is raised once the push for the enemy begins, or his
  // Priest is already down, which leaves its ten seconds to rise before a carrier comes with him.
  // Raised at once, it would take the Storm Power the first transports and guns are wanted for.
  move.budget += altarHeld;

  if (captures && sacrifices && (attack || held || enemyPriest(world, me, 'down'))) {
    const before = move.commands.length;
    buildAltar(world, move);
    because('no Altar yet and a captive in sight: the Priest builds one near the Temple');

    if (move.commands.length === before) {
      move.budget -= altarHeld;
      saving += altarHeld;

      if (held) {
        clearForAltar(world, move);
        because('a captive in hand and no room for an Altar: what stands in the way is salvaged');
      }
    }
  }

  buildOutpost(world, move, reached);
  because('unowned ground in reach: the Priest raises an Outpost');

  if (captures) {
    capture(world, move, transports);
    because('an enemy Priest is down: the nearest transports carry him off');
  }

  const ward = wardSpot(world, me, move.threat);

  if (ward) {
    move.commands.push({ t: 'movePriest', player: me, ...ward });
    because('a captive is chained to the Altar: the Priest goes beside it for the ritual');
  }

  const priest = world.priestOf(me);

  // "Like the Golem, your Priest also serves as a Transport": between his builds he carries
  // crystals, from the geyser nearest home that no enemy gun reaches, unless the mission denies it.
  // Not during a ritual, even once he stands by the Altar: a rune waits while he is away.
  if (priest && onFeet(world, priest) && !ward && !move.ritual && !priestBusy(world, move)) {
    const allowed = options.collect !== false && options.priestCollects !== false;
    const sent =
      allowed && priestCollect(world, move, priest, geysers, home, transports.length === 0);
    because(
      'the Priest has nothing to build: he carries crystals from a geyser out of fire, or comes home',
    );

    if (explain && !sent) {
      let why = 'the mission keeps him from collecting';

      if (allowed) {
        why =
          priest.goal === 'idle'
            ? 'no geyser he can walk to is out of enemy fire'
            : `he goes on with his ${priest.goal}`;
      }

      explain(`  the Priest (at ${priest.x},${priest.y}) has no order this move: ${why}`);
    }
  }

  prayForSpell(world, move);
  because('nothing else for the Priest in a multiplayer battle: he prays for a Spell');

  let target: Target | undefined;
  let head: Head | null = null;
  let first: { target: Target; head: Head | null; heads: Head[] } | null = null;
  let unitHeads: Head[] = [];
  let laidPieces = 0;
  /** A geyser the bridge has come up to with no piece in hand to join it: the hand is cycled. */
  let joinWanted: Target | undefined;
  const reach = bounds && reached ? reachField(world, move, reached, bounds) : null;

  // Grow toward each target a piece can be laid toward, as many bridges as the level grows in a
  // move, each from another piece in hand. The first target a piece goes toward decides where
  // units go; when none can be laid, the first target, the one most wanted, does.
  const targets = bridgeTargets(world, move, memory, attack, options.enemy, reach, reached);
  const candidates = targets.slice(0, params.bridgeHeads + SPARE_TARGETS);
  explain?.(`  bridge targets, best first: ${candidates.map(describeTarget).join('; ') || 'none'}`);

  for (const candidate of candidates) {
    if (laidPieces >= params.bridgeHeads) {
      break;
    }

    const field = skyField(world, move, candidate);
    const heads = bounds && reached ? bridgeHeads(world, me, field, bounds, reached) : [];
    first ??= { target: candidate, head: heads[0] ?? null, heads };
    let piece: Extract<Command, { t: 'dropPiece' }> | null = null;

    // A bridge that has come up to the enemy grows no further toward him: a piece into the sky
    // about him would only take the room the guns need. But a gun stands only off an open end of
    // the bridge; when no end faces room from which a gun reaches him or his Temple, one piece
    // turns an end that way. A geyser is still joined from a cell away.
    if (candidate.enemy && heads[0] && heads[0].need <= ARRIVED) {
      const marks: Mark[] = [candidate, ...enemyTemples(world, me, candidate)];

      if (reached && options.attack !== false && !anyFit(world, move, heads[0], marks)) {
        piece = slotPiece(world, move, memory, heads, move.usedHands, marks);

        const looked = !piece && memory?.slotLook === world.tick;

        // Come up to the point and no piece makes room for a gun there: another point next move.
        if (looked && memory && candidate.exact) {
          memory.badSieges.add(world.at(candidate.x, candidate.y));
          memory.siege = null;
        } else if (looked && bounds) {
          piece = pieceToHisFeet(world, move, candidate, bounds, reached);
        }
      }
    } else {
      // Near enough to the enemy's Temple that a piece could end where a gun reaches it: such a
      // piece before any that merely comes nearer: the shore by his Temple may lie in a notch
      // that no bridge end can face straight on.
      const temples =
        candidate.enemy && options.attack !== false ? enemyTemples(world, me, candidate) : [];
      const longest = knownShooters(world, me).reduce((most, def) => Math.max(most, def.range), 0);
      const near = heads
        .slice(0, SLOT_HEADS)
        .filter((from) =>
          temples.some((temple) => nearRect(from, temple) <= longest + SEARCH_RADIUS),
        );

      if (near.length && !anyFit(world, move, near[0]!, temples)) {
        piece = slotPiece(world, move, memory, near, move.usedHands, temples);
      }

      // The nearest head may sit in a pocket of the AI's own bridge, where every piece only leads
      // further from the target; then the bridge goes on from the next head whose piece comes
      // nearer than the nearest head already is.
      // Come up to a geyser's islet, the bridge joins it from there and nowhere else: growing on
      // from farther heads would only wind around it. A hand without a piece whose end meets the
      // islet is cycled, so that one comes.
      const arrived = !candidate.enemy && heads[0] && heads[0].need <= ARRIVED;
      const froms = arrived ? heads.filter((h) => h.need <= ARRIVED) : heads;

      for (const from of piece ? [] : froms) {
        // Told to keep off the enemy's island, it lays no bridge toward him; he still decides
        // where its units go.
        piece =
          reached && !(candidate.enemy && options.attack === false)
            ? bestPiece(world, move, from, field, reached, move.usedHands, Infinity)
            : null;

        if (piece) {
          break;
        }
      }

      if (!piece && arrived) {
        joinWanted ??= candidate;
      }
    }

    if (!piece) {
      continue;
    }

    drop(world, move, piece);
    because(`a bridge toward ${describeTarget(candidate)}`);
    laidPieces++;

    if (!target) {
      target = candidate;
      head = heads[0] ?? null;
      unitHeads = heads;
    }
  }

  // The Temple draws a piece only into a free slot: a full hand of pieces that come nearer to no
  // target would stop the bridge for good. The one that fits worst goes to the back of the island,
  // where it is in nobody's way, and the next second a new one comes.
  const grows =
    joinWanted
    ?? (first && !(first.target.enemy && options.attack === false) ? first.target : null);

  if (
    (laidPieces === 0 || joinWanted)
    && grows
    && bounds
    && reached
    && player.hand.length - move.usedHands.size >= handSize(world, player) - 1
  ) {
    const dump = dumpPiece(world, move, skyField(world, move, grows), grows, bounds, reached);

    if (dump) {
      drop(world, move, dump);
      because('a full hand and no piece comes nearer: the worst goes to the back of the island');
    }
  }

  // Units go where the bridge is most wanted: to the enemy, when attacking, even in a move whose
  // only piece went on toward a geyser because none could be laid nearer to him.
  if (first && (!target || (attack && first.target.enemy))) {
    target = first.target;
    head = first.head;
    unitHeads = first.heads;
  }

  // Guns face the enemy. When the bridge of this move went toward a geyser, they go to the own
  // bridge head nearest him, where he would come from: a gun by a geyser far from him has
  // nothing to shoot at. A geyser takes guns only in a defence, once the enemy is at it.
  if (target && !target.enemy) {
    const foe = targets.find((t) => t.enemy);
    const heads =
      foe && bounds && reached
        ? bridgeHeads(world, me, skyField(world, move, foe), bounds, reached)
        : [];
    target = foe;
    head = heads[0] ?? null;
    unitHeads = heads;
  }

  // The arm toward the enemy carries its Energy as it grows, ahead of the guns that will want it:
  // a Generator for every stretch of bridge, laid while the pieces are still going down.
  if (attack && first?.target.enemy && first.head && options.attack !== false) {
    carryEnergy(world, move, first.head, first.target);
    because('the arm toward the enemy carries Energy with it: a Generator along the way');
  }

  // Guns at the enemy go from whatever own ground is nearest his Temple and his Priest, which is
  // not always the head the bridge grows from.
  if (target?.enemy && bounds && reached && home) {
    const marks = enemyMarks(world, me, target);
    // Only ground on the enemy's side of the Temple: a gun behind it faces nothing.
    const ownFar = marks.reduce(
      (least, mark) => Math.min(least, farRect(centre(home), mark)),
      Infinity,
    );
    const gunHeads = headsNear(world, me, bounds, reached, marks).filter((h) => h.need < ownFar);

    if (gunHeads.length) {
      head = gunHeads[0]!;
      unitHeads = gunHeads;
    }
  }

  if (target && head && bounds) {
    const shooters = world.buildingsOf(me).filter((b) => world.def(b.type).dps > 0).length;
    const hoards = hoarding(move.budget, knownShooters(world, me));

    // Guns at the enemy until the level's number have his Priest in reach, or his Temple: a Priest
    // who keeps out of the fire is still brought down once his Temple, which heals him past half,
    // is gone. Then the Storm Power waits for the capture.
    const marks: Mark[] = target.enemy ? enemyMarks(world, me, target) : [];
    const covering = world
      .buildingsOf(me)
      .filter((b) => marks.some((mark) => covers(world, b, mark))).length;
    // The bridge has come up to the enemy once a gun by its head would reach his Temple or his
    // Priest: the longest-ranged gun it knows, laid within the radius guns go from a head.
    const longest = knownShooters(world, me).reduce((most, def) => Math.max(most, def.range), 0);
    const atPriest =
      target.enemy && marks.some((mark) => nearRect(head, mark) <= longest + UNIT_RADIUS);

    // His Temple heals him and has thousands of hit points: once the guns reach it, more come
    // until they bring it down within the level's siegeSeconds, whatever its number on the
    // Priest. Not while his Priest is already taken: then the Temple is beside the point.
    const taken = enemyPriest(world, me, 'carried') ?? enemyPriest(world, me, 'chained');
    const temple = target.enemy && !taken ? enemyTempleAt(world, me, target) : undefined;
    const templeMark = temple ? [{ x: temple.x, y: temple.y, fx: temple.fx, fy: temple.fy }] : [];
    const templeDps = world.buildingsOf(me).reduce((sum, b) => {
      const def = world.def(b.type);
      return sum + (templeMark.some((mark) => covers(world, b, mark)) ? groundDps(def) : 0);
    }, 0);
    const siege = atPriest && temple !== undefined && temple.hp > templeDps * params.siegeSeconds;
    const reasons = [
      ...(atPriest && covering < params.concentrate
        ? [`the enemy Priest is in reach and ${covering} of ${params.concentrate} guns cover him`]
        : []),
      ...(siege
        ? [`his Temple has ${temple.hp} hit points against ${templeDps.toFixed(1)} a second`]
        : []),
      ...(shooters < DEFENCE_SHOOTERS
        ? [`it has ${shooters} shooters, fewer than the ${DEFENCE_SHOOTERS} it keeps facing him`]
        : []),
      ...(hoards ? [`Storm Power ${move.budget} is more than it can use otherwise`] : []),
    ];
    const at = `the head at ${head.x},${head.y} toward ${describeTarget(target)}`;
    explain?.(
      reasons.length
        ? `  wants guns at ${at}: ${reasons.join('; ')}`
        : `  no guns at ${at}: ${shooters} shooters, no hoard, the enemy Priest not in reach`,
    );

    if (reasons.length) {
      // As many as the level lays in a move, each of another type: the refresh after a unit
      // keeps the same type from coming twice, as it keeps a player. Guns aimed at the Priest go
      // where they reach him; a hoard buys guns by the head wherever they stand.
      // Guns for the siege go where they reach the Temple; the first of them may reach the Priest
      // instead, since either is a start.
      let aims: readonly Mark[] | undefined;

      if (atPriest && !hoards) {
        aims = siege && templeDps > 0 ? templeMark : marks;
      }

      while (move.actions < params.actionsPerMove && bestUnit(world, move, head, target, aims)) {
        // each pass lays one more
      }

      // The sky about the nearest head may be full; the farther heads along the bridge take the
      // guns then, and a hoard buys guns about the Temple when the whole bridge is full.
      for (const other of unitHeads.slice(1)) {
        while (move.actions < params.actionsPerMove && bestUnit(world, move, other, target, aims)) {
          // each pass lays one more
        }
      }

      // Not while his Priest lies to be fetched: such guns would be salvaged for the fare at once.
      if (hoards && home && !captive && move.actions < params.actionsPerMove) {
        while (
          move.actions < params.actionsPerMove
          && bestUnit(world, move, centre(home), target, undefined, ALTAR_RADIUS)
        ) {
          // each pass lays one more
        }
      }
    }

    because(`guns at ${at}`);

    if (target.enemy && shooters >= DEFENCE_SHOOTERS) {
      barrier(world, move, head);
      because('the bridge comes up to the enemy: a barrier or anti-air at its head');
    }
  }

  if (explain && !move.commands.length) {
    explain('  nothing to do this move');
  }

  if (memory) {
    remember(memory, player.storm, player.storm - move.budget - reserve - saving);
  }

  return move.commands;
}

/** Work grids reused between moves so a move allocates no 256×256 arrays. They carry nothing
 * from one move to the next: each use overwrites them first. */
/** Targets tried beyond the bridges a move grows, in case the first are boxed in (invented). Each
 * costs a walk of the whole sky. */
const SPARE_TARGETS = 2;
