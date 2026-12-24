/**
 * A move of the skirmish computer, step by step: what it knows is taken in once, then each step of
 * `play` spends what the ones before it left. The order of the steps is their order of worth: the
 * capture of an enemy Priest and a lost Temple first, then the defence, the economy, and last the
 * front (front.ts).
 */
import type { Command } from '../../commands.js';
import { flies } from '../../defs.js';
import { holdsCaptive } from '../../rules/capture.js';
import { TPS, type Building, type Geyser, type Player, type Transport } from '../../state.js';
import { ALTAR } from '../../unit-types.js';
import type { DeepReadonly, WorldView } from '../../view.js';
import { wantedTransports } from '../economy.js';
import { ALARM_DISTANCE, defendScore, pushing } from '../goals.js';
import { remember, type AiMemory } from '../memory.js';
import { CAMPAIGN, DIFFICULTY, type AiExplain, type AiOptions, type AiParams } from '../params.js';
import { threatMap } from '../threat.js';
import {
  buildAltar,
  buildOutpost,
  clearForAltar,
  equip,
  keepGround,
  raiseTemple,
  salvageWrecks,
} from './base.js';
import {
  buyCatcher,
  capture,
  CATCH_SECONDS,
  catchSeconds,
  crystalsIn,
  fundCapture,
  guardAltar,
  knowsWings,
  makeWings,
  NO_WAY_BACK,
  wardSpot,
} from './capture.js';
import { castSpells, fetchSpell, prayForSpell } from './casting.js';
import {
  breach,
  clearWay,
  defendGround,
  freePriest,
  roadTo,
  sense,
  type Press,
} from './defence.js';
import { pushFront, type Position } from './front.js';
import {
  geysersFor,
  ownBounds,
  reachableGeysers,
  stuck,
  walkableFrom,
  waysTo,
  within,
  type Ways,
} from './ground.js';
import { describeCommand, noticed, type Bounds, type Move, type View } from './move.js';
import {
  captiveComing,
  enemyGuns,
  enemyPriest,
  groundDps,
  homeOf,
  knownShooters,
  onFeet,
  owned,
  priestBusy,
} from './sides.js';
import {
  collect,
  newTransport,
  priestCollect,
  recallPriest,
  standApart,
  transportKinds,
} from './transports.js';

/** Geysers with stock on own ground after which the AI bridges toward the enemy (invented). */
const ENOUGH_GEYSERS = 3;
/** Storm Power at which the AI attacks even with fewer geysers (invented). */
const ATTACK_STORM = 4000;

/** The commands of one move of a side of a skirmish. */
export function skirmishMove(
  world: WorldView,
  options: AiOptions,
  memory: AiMemory | undefined,
  explain: AiExplain | undefined,
): Command[] {
  const player = world.players.get(options.player);
  return player && world.winner === null
    ? new Turn(world, options, memory, explain, player).play()
    : [];
}

/** The level's knobs, turned down where the mission denies an ability. */
function paramsOf(options: AiOptions): Readonly<AiParams> {
  return {
    ...(options.difficulty ? DIFFICULTY[options.difficulty] : CAMPAIGN),
    ...(options.concentrate === false ? { concentrate: 1 } : {}),
    ...(options.encircle === false ? { bridgeHeads: 1 } : {}),
  };
}

class Turn implements Position {
  readonly move: Move;
  readonly home: View<Building> | undefined;
  readonly reached: Uint8Array | null;
  readonly bounds: Bounds | null;
  readonly captive: Position['captive'];
  attack = false;

  private readonly me: number;
  private readonly params: Readonly<AiParams>;
  /** Whether the level carries off enemy Priests, and whether it sacrifices them. */
  private readonly captures: boolean;
  private readonly sacrifices: boolean;
  private readonly transports: View<Transport>[];
  /** Transports that can still bring something home. */
  private readonly working: number;
  private readonly geysers: View<Geyser>[];
  private readonly pressure: Press;
  /** How much a defence is wanted, 0 for not at all. */
  private readonly defend: number;
  /** The ways to the enemy Priest who is down, and seconds until the first transport is by him. */
  private readonly ways: Ways | null;
  private readonly soonest: number;
  /** Whether that Priest can be fetched, now or by a transport this side knows how to make. */
  private readonly catchable: boolean;
  /** What an Altar for a captive costs, while one is to be had and there is none. */
  private readonly altarCost: number;
  /** Whether a captive is already in the hands of a transport of this side. */
  private readonly held: boolean;

  /** Storm Power kept by this move for the next ones. */
  private saving = 0;
  /** Storm Power held back for a defence, until a defence is called for. */
  private reserve = 0;
  private altarHeld = 0;
  /** What a transport for the capture costs, while there is none and one can be had. */
  private catchFare = 0;
  private fareHeld = 0;
  /** The Workshop that gets a slot or its unit in this move for the capture. */
  private shop: number | null = null;
  /** Commands already told to `explain`. */
  private told = 0;

  constructor(
    readonly world: WorldView,
    readonly options: AiOptions,
    readonly memory: AiMemory | undefined,
    readonly explain: AiExplain | undefined,
    private readonly player: DeepReadonly<Player>,
  ) {
    const me = options.player;
    const params = paramsOf(options);
    this.me = me;
    this.params = params;
    this.captures = params.captures && options.capture !== false;
    // Against a player only the highest ranks raise an Altar: the others hold his Priest and no more.
    this.sacrifices =
      params.sacrifices
      || ![...world.players.values()].some((p) => p.alive && !p.ai && world.hostile(p.id, me));
    const seen = noticed(world, memory, params.reactionMoves * params.moveSeconds);
    // The commands of one move are checked against the same world, so this move's own spending and
    // cells are tracked here: later commands must not count on Storm Power or ground already used.
    this.move = {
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
      // With a captive chained on the own Altar, or carried toward it, the Priest is for the ritual
      // alone: nothing is raised by him meanwhile, nor does he go collecting.
      ritual: captiveComing(world, me),
      params,
      guns: enemyGuns(world, me, seen),
      actions: 0,
      energized: false,
      usedHands: new Set(),
    };
    keepGround(world, this.move, this.captures && this.sacrifices);

    this.transports = owned<Transport>(world, me, 'transport');
    // Ground the transports can walk to now; joining anything else is what a bridge is for.
    this.home = homeOf(world, me);
    this.reached = this.home ? walkableFrom(world, me, this.home) : null;
    this.geysers =
      this.home && this.reached ? reachableGeysers(world, me, this.home, this.reached) : [];
    this.bounds = ownBounds(world, me);
    this.pressure = sense(world, this.move, memory, this.bounds);
    this.defend = defendScore(this.pressure);
    // One whose way home fell behind it earns nothing.
    this.working = this.transports.filter((t) => !stuck(world, me, t, this.reached)).length;

    this.captive = this.captures ? enemyPriest(world, me, 'down') : undefined;
    this.ways = this.captive ? waysTo(world, this.move, this.captive) : null;
    this.soonest = this.secondsToCaptive();
    this.catchable = this.canCatch();
    this.held = [...world.entities.values()].some(
      (e) => e.kind === 'transport' && e.owner === me && holdsCaptive(world, e),
    );
    this.altarCost = this.altarPrice();
  }

  play(): Command[] {
    this.tellSituation();
    this.payForCatcher();
    this.raiseLostTemple();
    this.holdBack();
    this.answerEnemy();
    this.buyFirstTransport();
    this.clearWayToCaptive();
    this.runEconomy();
    this.payForCapture();
    this.useSpells();
    this.equipWorkshops();
    this.decideAttack();
    this.raiseAltar();
    this.takeOutpost();
    this.carryCaptive();
    this.sendPriest();
    pushFront(this);

    if (!this.move.commands.length) {
      this.explain?.('  nothing to do this move');
    }

    if (this.memory) {
      const { storm } = this.player;
      remember(this.memory, storm, storm - this.move.budget - this.reserve - this.saving);
    }

    return this.move.commands;
  }

  because(why: string): void {
    if (this.explain) {
      for (const command of this.move.commands.slice(this.told)) {
        this.explain(`  ${why} → ${describeCommand(command)}`);
      }
    }

    this.told = this.move.commands.length;
  }

  // --- what the move knows

  private tellSituation(): void {
    const { pressure, params, world } = this;
    this.explain?.(
      `[${(world.tick / TPS).toFixed(1)}s] side ${this.me} (${params.moveSeconds}s moves): `
        + `Storm Power ${this.player.storm}; `
        + `defence wanted ${this.defend.toFixed(2)} (under fire: ${pressure.fired}, `
        + `losses: ${pressure.losses}, enemy ground ${pressure.approach ?? 'none'} cells near of `
        + `${ALARM_DISTANCE}); geysers reached: ${this.geysers.length}; `
        + `transports: ${this.transports.length}`,
    );
  }

  private get flying(): boolean {
    return this.transports.some((t) => flies(this.world.def(t.type)));
  }

  /** The arm to the enemy's island is hundreds of cells long, a walk of minutes: a transport is
   * bought by his Priest then, and one that flies above all, which needs no way to him and none
   * back. */
  private get wantsCatcher(): boolean {
    return this.soonest > CATCH_SECONDS && this.options.collect !== false;
  }

  private secondsToCaptive(): number {
    const { captive, ways, world } = this;
    return captive && ways
      ? this.transports
          .filter((t) => crystalsIn(world, t) !== null)
          .reduce((least, t) => Math.min(least, catchSeconds(world, t, captive, ways)), Infinity)
      : 0;
  }

  private canCatch(): boolean {
    const { captive, reached, world } = this;
    return (
      captive !== undefined
      && ((reached !== null && within(world, reached, captive))
        || this.flying
        || (this.wantsCatcher && knowsWings(world, this.me)))
    );
  }

  /** An enemy Priest is down where a transport can get to him, or already in the hands of one that
   * only waits for an Altar, and there is none to take him to. */
  private altarPrice(): number {
    const wanted =
      this.sacrifices
      && (this.catchable || this.held)
      && !this.world.buildingsOf(this.me).some((b) => b.type === ALTAR);
    return wanted ? (this.world.defs.get(ALTAR)?.cost ?? 0) : 0;
  }

  // --- the purse

  /** Take up to `amount` out of what this move may still spend. */
  private hold(amount: number): number {
    const held = Math.min(this.move.budget, amount);
    this.move.budget -= held;
    return held;
  }

  /** Keep up to `amount` for the next moves. */
  private save(amount: number): number {
    const saved = this.hold(amount);
    this.saving += saved;
    return saved;
  }

  private holdAltar(): void {
    this.altarHeld += this.hold(this.altarCost - this.altarHeld);
  }

  // --- the steps

  /** The capture is the game: its transport comes before all else, a lost Temple too, and its price
   * is saved until there is enough. */
  private payForCatcher(): void {
    const { captive, ways, world, move } = this;

    if (!captive || !ways || !this.wantsCatcher) {
      return;
    }

    this.catchFare = buyCatcher(world, move, captive, ways, this.soonest);
    this.because('an enemy Priest is down and every transport far from him: one is bought by him');

    if (!this.flying) {
      const made = makeWings(world, move);
      this.because('no Workshop makes a transport that flies to fetch him with: one shall');
      this.shop = made.shop;
      this.catchFare = Math.max(this.catchFare, made.fare);
    }

    this.fareHeld = this.save(this.catchFare);
    this.explain?.(`  ${this.fareHeld} kept toward a transport to fetch the enemy Priest with`);
  }

  private raiseLostTemple(): void {
    raiseTemple(this.world, this.move, this.memory);
    this.because(
      'the Temple is lost: the Priest raises another, and its price is saved until then',
    );
  }

  /** The price of an Altar for a captive is held from everything but a defence under fire, the
   * defence reserve too, until the Altar takes it. The reserve is held from all but a defence. */
  private holdBack(): void {
    if (!this.pressure.fired) {
      this.holdAltar();
    }

    if (this.defend === 0) {
      const prices = knownShooters(this.world, this.me).map((def) => def.cost);
      const cheapest = prices.length ? Math.min(...prices) : 0;
      this.reserve = this.hold(this.params.reserveShooters * cheapest);
    }

    this.explain?.(`  ${this.reserve} held back for a defence`);
  }

  private answerEnemy(): void {
    const { world, move, memory, bounds, reached, pressure } = this;
    this.save(freePriest(world, move, memory, bounds, reached));
    this.because('the own Priest lies under enemy guns: guns that reach the ones on him');

    if (this.defend > 0) {
      defendGround(world, move, pressure, bounds);
      this.because(`defence (wanted ${this.defend.toFixed(2)}): a gun where the enemy presses`);
    }

    if (memory && this.params.breaches) {
      breach(world, move, memory, pressure, bounds, reached);
      this.because('an enemy bridge comes near: a cheap unit beside it, salvaged for its blast');
    }
  }

  /** Without a transport the side earns only by its Priest's walks: the first one comes before
   * everything but a defence, with nothing kept back, not even the reserve for a defence, and its
   * price is saved until it can be paid. */
  private get lacksTransport(): boolean {
    return this.options.collect !== false && this.working === 0;
  }

  private buyFirstTransport(): void {
    const { world, move } = this;

    if (!this.lacksTransport) {
      return;
    }

    const before = move.commands.length;
    move.budget += this.reserve;
    newTransport(world, move, this.geysers.length === 0, 0);
    this.because('no transport yet: the first is bought before anything but a defence');
    this.reserve = this.hold(this.reserve);

    if (move.commands.length === before) {
      const fares = transportKinds(world, this.me).map((def) => def.cost);
      const kept = this.save(fares.length ? Math.min(...fares) : 0);
      this.explain?.(`  no transport yet: ${kept} kept toward the first`);
    }
  }

  /** Nobody would live to carry the enemy Priest off, nor can one be bought that would. After the
   * first transport: a side that earns nothing lays a gun a minute, and he outlasts them. */
  private clearWayToCaptive(): void {
    const { captive, world, move, memory, bounds, reached } = this;

    if (!captive || !this.ways || this.soonest < NO_WAY_BACK || this.catchFare !== 0) {
      return;
    }

    const road = roadTo(world, this.me, this.transports, captive);
    this.save(clearWay(world, move, memory, bounds, reached, captive, road));
    this.because(
      'an enemy Priest is down and no carrier would live: guns for those that would kill it',
    );
  }

  private runEconomy(): void {
    const { world, move, options, transports, geysers } = this;

    if (this.memory) {
      salvageWrecks(world, move, this.memory, this.params.wreckChance);
      this.because('a unit about to fall: salvaged before the enemy has it');
    }

    if (options.collect === false) {
      return;
    }

    collect(world, move, transports, geysers, options.avoidDanger !== false);
    this.because('an idle transport: to a loose crystal, or the geyser fewest transports work');

    // Transports for the geysers in reach, on foot or in the air, unless the mission says how many:
    // before Workshops and guns, because every transport short is 200 Storm Power a trip not earned,
    // and nothing is kept back for them but the defence reserve.
    const mined = this.flying ? geysersFor(world, this.me).length : geysers.length;
    const wanted = options.transports ?? wantedTransports(mined, this.params.maxTransports);

    if (!this.lacksTransport && this.working < wanted) {
      newTransport(world, move, geysers.length === 0, 0);
      this.because(`${this.working} transports, ${wanted} wanted for ${mined} geysers`);
    }
  }

  /** A captive to be had and no transport by him to carry him or no Altar to take him to, nor the
   * Storm Power for them: what stands out of the fight is salvaged for it, since the capture is the
   * game. With the Temple lost, its price is what is salvaged for. */
  private payForCapture(): void {
    if (!this.catchable || !this.home) {
      return;
    }

    const { budget } = this.move;

    if (this.catchFare + this.altarCost > budget + this.fareHeld + this.altarHeld) {
      fundCapture(this.world, this.move);
      this.because(
        'an enemy Priest is down and no transport or Altar for him: salvaged for the fare',
      );
    }

    this.holdAltar();
  }

  private useSpells(): void {
    const { world, move, transports } = this;
    guardAltar(world, move);
    this.because('a captive on the Altar: guns kept about it');
    fetchSpell(world, move, transports);
    this.because('a Spell on an Obelisk in reach: a transport fetches it');
    castSpells(world, move, transports);
    this.because('a carried Spell is worth its price: cast, or taken to where it is worth most');
  }

  private equipWorkshops(): void {
    const wings = this.geysers.length === 0 || (this.captures && (this.memory?.pushing ?? false));
    equip(this.world, this.move, wings, this.shop);
    this.because('Workshops: a Workshop for a Fury it knows, filled slots, an Upgrade');
  }

  /** Toward the enemy once the economy is up, and the AI's guns outweigh his for the level. */
  private decideAttack(): void {
    const { world, geysers, player, memory, params } = this;
    const dps = (guns: readonly View<Building>[]) =>
      guns.reduce((sum, b) => sum + groundDps(world.def(b.type)), 0);
    const own = dps(world.buildingsOf(this.me));
    const enemy = dps(this.move.guns);
    const enough = this.options.geysers ?? ENOUGH_GEYSERS;
    this.attack =
      (geysers.length >= enough || player.storm >= ATTACK_STORM)
      && pushing(own, enemy, params.pushRatio, memory?.pushing ?? false);

    if (memory) {
      memory.pushing = this.attack;
    }

    this.explain?.(
      `  push for the enemy: ${this.attack} (geysers ${geysers.length} of `
        + `${enough} or Storm Power ${ATTACK_STORM}; ground guns `
        + `${own.toFixed(1)} against his ${enemy.toFixed(1)}, ${params.pushRatio}× wanted)`,
    );
  }

  /** The Altar is for a captive alone: it is raised once the push for the enemy begins, or his
   * Priest is already down, which leaves its ten seconds to rise before a carrier comes with him.
   * Raised at once, it would take the Storm Power the first transports and guns are wanted for. */
  private raiseAltar(): void {
    const { world, move } = this;
    move.budget += this.altarHeld;

    if (!this.captures || !this.sacrifices || !(this.attack || this.held || this.captive)) {
      return;
    }

    const before = move.commands.length;
    buildAltar(world, move);
    this.because('no Altar yet and a captive in sight: the Priest builds one near the Temple');

    if (move.commands.length === before) {
      move.budget -= this.altarHeld;
      this.saving += this.altarHeld;

      if (this.held) {
        clearForAltar(world, move);
        this.because(
          'a captive in hand and no room for an Altar: what stands in the way is salvaged',
        );
      }
    }
  }

  /** Whether the ritual is near: an enemy Priest can be fetched, or is in hand already. */
  private get ritualNear(): boolean {
    return this.captures && this.sacrifices && (this.catchable || this.held);
  }

  private takeOutpost(): void {
    // An Outpost is raised far forward, and the Priest is soon wanted at the Altar.
    if (this.ritualNear) {
      return;
    }

    buildOutpost(this.world, this.move, this.reached);
    this.because('unowned ground in reach: the Priest raises an Outpost');
  }

  private carryCaptive(): void {
    if (this.captures) {
      capture(this.world, this.move, this.transports);
      this.because('an enemy Priest is down: the nearest transports carry him off');
    }
  }

  private sendPriest(): void {
    const { world, move, me } = this;
    const ward = wardSpot(world, me, move.threat);

    if (ward) {
      move.commands.push({ t: 'movePriest', player: me, ...ward });
      this.because('a captive is chained to the Altar: the Priest goes beside it for the ritual');
    } else {
      this.priestWalks();
    }

    prayForSpell(world, move);
    this.because('nothing else for the Priest in a multiplayer battle: he prays for a Spell');
  }

  /** "Like the Golem, your Priest also serves as a Transport": between his builds he carries
   * crystals, from the geyser nearest home that no enemy gun reaches, unless the mission denies it.
   * Not during a ritual, even once he stands by the Altar: a rune waits while he is away. */
  private priestWalks(): void {
    const { world, move, options, geysers, home } = this;
    const priest = world.priestOf(this.me);

    if (!priest || !onFeet(world, priest) || move.ritual || priestBusy(world, move)) {
      return;
    }

    const altar = world.buildingsOf(this.me).find((b) => b.type === ALTAR) ?? home;

    if (this.ritualNear && altar && recallPriest(world, move, priest, altar)) {
      this.because('a captive to come and the Priest far from home: he goes back for the ritual');
      return;
    }

    const allowed = options.collect !== false && options.priestCollects !== false;
    const sent =
      allowed && priestCollect(world, move, priest, geysers, home, this.transports.length === 0);
    this.because(
      'the Priest has nothing to build: he carries crystals from a geyser out of fire, or comes home',
    );

    if (!sent && standApart(world, move, priest)) {
      this.because('the Priest has nothing to do: he waits where the blast of his Temple ends');
    } else if (this.explain && !sent) {
      let why = 'the mission keeps him from collecting';

      if (allowed) {
        why =
          priest.goal === 'idle'
            ? 'no geyser he can walk to is out of enemy fire'
            : `he goes on with his ${priest.goal}`;
      }

      this.explain(`  the Priest (at ${priest.x},${priest.y}) has no order this move: ${why}`);
    }
  }
}
