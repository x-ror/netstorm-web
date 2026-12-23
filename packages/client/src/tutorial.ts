/**
 * The steps of the original's six tutorials ("Early Missions"; TutorialMission of netstorm.game
 * 10.82, FUN_004f94d0 to FUN_004f9f50). A tutorial is a mission with no computer to play its
 * other side. Its pages `[A.]`, `[B.]`… are steps: each waits for the player to do what its page
 * asks, and then the next one comes. Some steps also give the player what they are about: Knowledge,
 * the Altar, the right to salvage. All of it is of the interface alone; only the geysers of the first
 * tutorial, which come up at its step D, are the simulation's (`geysersAfter`).
 */
import {
  type Building,
  type DeepReadonly,
  type Entity,
  type Event,
  type Priest,
  Terrain,
  TPS,
  type WorldView,
} from '@netstorm/sim';

/** Cells of bridge the pupil lays before a step ends: more than 7, then more than 18. */
const FIRST_BRIDGE = 8;
export const PLENTY_OF_BRIDGE = 19;
/** Storm Power of the first Crystal, and that the first tutorial ends at. */
const FIRST_CRYSTAL = 200;
const SAVINGS = 600;
/** Sun Disc Throwers built by the end of steps D, E and G of the second tutorial. */
const ONE = 1;
const TWO = 2;
const FOUR = 4;
/** Seconds something stays on the screen before the step goes on. */
const LOOK_AT_TEMPLE = 4;
const LOOK_AT_BASE = 5;
const AFTER_SALVAGE = 2;
const WRONG_BUILDING = 2;
/** Ticks from the end of a step to the page of the next: half a second and ten calls more
 * (FUN_004f93d0, FUN_004fa2a0). */
const PAGE_DELAY = 10;

const LETTER_A = 'a'.charCodeAt(0);
/** The tutorial whose losses are told of. */
const FIFTH = 5;

type View = DeepReadonly<Entity>;

/** What a tutorial looks at. */
export type TutorialWorld = Pick<
  WorldView,
  | 'tick'
  | 'players'
  | 'entities'
  | 'defs'
  | 'terrain'
  | 'attachedGround'
  | 'priestOf'
  | 'at'
  | 'inside'
  | 'hostile'
>;

/** What to do now: show a page of the script, let go of the selected unit. */
export interface TutorialMove {
  page?: string;
  deselect?: boolean;
}

interface Step {
  /** Whether the step's work is done. */
  done: (t: Tutorial) => boolean;
  /** Seconds to wait once it is. */
  hold?: number;
  /** Types of unit the player is given as the step begins. */
  gives?: readonly string[];
  /** The step lets go of the selected unit as it ends. */
  deselect?: boolean;
}

const making = (...types: string[]) => ({
  done: (t: Tutorial) => types.every((type) => t.makes(type)),
});
const happened = (what: Event['what']) => ({ done: (t: Tutorial) => t.saw(what) });

const STEPS: Readonly<Record<number, readonly Step[]>> = {
  1: [
    { done: (t) => t.wentHome || t.laid > 0 },
    { done: (t) => t.laid >= FIRST_BRIDGE },
    { done: (t) => t.laid >= PLENTY_OF_BRIDGE },
    { done: (t) => t.reachesGeyser() },
    { done: (t) => t.storm() >= FIRST_CRYSTAL },
    { done: (t) => t.storm() >= SAVINGS },
  ],
  2: [
    { done: (t) => t.built('Energy') > 0 },
    { done: (t) => t.built('Production') > 0, gives: ['sunfactory'], deselect: true },
    making('sunarcher'),
    { done: (t) => t.built('sunarcher') >= ONE },
    { done: (t) => t.built('sunarcher') >= TWO, deselect: true },
    { done: (t) => t.picked('Energy'), hold: LOOK_AT_TEMPLE, deselect: true },
    { done: (t) => t.built('sunarcher') >= FOUR, deselect: true },
    { ...happened('salvaged'), hold: AFTER_SALVAGE },
  ],
  3: [
    happened('delivered'),
    { done: (t) => t.reachesEnemy() },
    making('sunarcher'),
    {
      done: (t) => ['wind', 'rain', 'thunder'].some((fury) => t.makes(`${fury}battery`)),
      gives: ['windbattery'],
    },
    { done: (t) => t.landed('sunarcher') },
    { done: (t) => t.enemyIs('down', 'carried', 'chained') },
    { done: (t) => t.enemyIs('carried', 'chained') },
  ],
  4: [
    making('sunarcher', 'windbattery'),
    { done: (t) => t.enemies('suncannon') === 0 },
    { ...making('suncannon'), gives: ['suncannon'] },
    { done: (t) => t.enemies('sunarcher') === 0 },
    { done: (t) => t.enemyIs('carried', 'chained') },
    { done: (t) => t.standing('altar') > 0, gives: ['altar'] },
    { done: (t) => t.enemyIs('chained') },
    { done: (t) => t.enemyGone() },
  ],
  5: [
    { done: (t) => t.underFire('sunblocker') },
    making('sunarcher', 'suncannon', 'sunblocker', 'windbattery'),
    {
      done: (t) => t.picked('sunaviary') || t.enemies('thundercannon', 'sunaviary') === 0,
      hold: LOOK_AT_BASE,
      deselect: true,
    },
    { done: (t) => t.enemies('thundercannon', 'sunaviary') === 0 },
    { done: (t) => t.hasSpell() },
    { done: (t) => t.enemyGone() },
  ],
  6: [
    { done: (t) => t.standing('windballoon') > 0 && t.standing('windbattery') > 0 },
    happened('delivered'),
    { ...making('windarcher'), gives: ['windarcher'] },
    { done: (t) => t.standing('windarcher') > 0 },
    { done: (t) => t.enemies('sunarcher', 'sunaviary', 'thundercannon') === 0 },
  ],
};

/** The units of the player's a tutorial gives in time, for him to know from the start: they stay
 * out of his windows until their step. */
export function lessonsOf(number: number): string[] {
  return (STEPS[number] ?? []).flatMap((step) => step.gives ?? []);
}

export class Tutorial {
  /** Types of unit left out of the player's windows. */
  readonly denied: Set<string>;
  /** Cells of bridge he has laid. */
  laid = 0;
  /** He has gone back to his Temple (F4). */
  wentHome = false;
  readonly #steps: readonly Step[];
  #step = 0;
  /** What has happened since the last look. */
  readonly #events = new Set<Event['what']>();
  /** His buildings that have ever stood finished, by id. */
  readonly #built = new Map<number, string>();
  /** Ground of the enemy's island: where his Priest started, and all that is joined to it. */
  readonly #enemyGround: ReadonlySet<number>;
  /** Tick on which the step's hold ends; null while it has not begun. */
  #until: number | null = null;
  /** Tick on which the page of the step comes up; null once it has. */
  #page: number | null = null;
  /** Tick on which he is told that he has the wrong building. */
  #wrong: number | null = null;
  /** Pages of a loss that have been shown. */
  readonly #told = new Set<string>();
  #selected: View | undefined;

  constructor(
    readonly number: number,
    allowed: readonly string[],
    private readonly world: TutorialWorld,
    private readonly me: number,
  ) {
    this.#steps = STEPS[number] ?? [];
    const lessons = lessonsOf(number);
    this.denied = new Set(
      [...world.defs.keys()].filter((id) => !allowed.includes(id) || lessons.includes(id)),
    );
    this.#enemyGround = this.#islandOfEnemy();
  }

  /** The page of the step the player is at: what "Review Mission Objectives" shows. */
  get page(): string {
    return `${String.fromCharCode(LETTER_A + this.#step)}.`;
  }

  /** Whether bridge may be taken in hand: not before the first tutorial has told of it. */
  get bridges(): boolean {
    return this.number !== 1 || this.#step > 0;
  }

  /** Whether the player's units may be salvaged: the second tutorial allows it as it teaches it. */
  get salvage(): boolean {
    return this.number === 2 && this.#step >= this.#steps.length - 1;
  }

  /** Something happened in the battle. */
  note(event: Event): void {
    if (event.what === 'bridge' && event.who === this.me) {
      this.laid += event.data.length;
    }

    if (event.who === this.me) {
      this.#events.add(event.what);
    }
  }

  /** Look at the battle, once a tick while no page is open. */
  look(selected: View | undefined): TutorialMove | null {
    this.#selected = selected;

    for (const entity of this.#own()) {
      if (entity.rising === 0) {
        this.#built.set(entity.id, entity.type);
      }
    }

    if (this.#page !== null) {
      // The step before is over and its page is on its way: nothing counts meanwhile.
      this.#events.clear();

      if (this.world.tick < this.#page) {
        return null;
      }

      this.#page = null;
      return { page: this.page };
    }

    const move = this.#loss() ?? this.#mistake() ?? this.#advance();
    this.#events.clear();
    return move;
  }

  #advance(): TutorialMove | null {
    const step = this.#steps[this.#step];

    if (!step || (this.#until === null && !step.done(this))) {
      return null;
    }

    this.#until ??= this.world.tick + (step.hold ?? 0) * TPS;

    if (this.world.tick < this.#until) {
      return null;
    }

    this.#step++;
    this.#until = null;
    this.#page = this.world.tick + PAGE_DELAY;

    for (const type of this.#steps[this.#step]?.gives ?? []) {
      this.denied.delete(type);
    }

    return step.deselect ? { deselect: true } : {};
  }

  /** The second tutorial wants the Workshop picked, and the pupil has the Temple. */
  #mistake(): TutorialMove | null {
    if (this.page !== 'c.' || this.number !== 2 || !this.picked('Energy')) {
      return null;
    }

    this.#wrong ??= this.world.tick + WRONG_BUILDING * TPS;
    return this.world.tick < this.#wrong ? null : { page: 'notvortex', deselect: true };
  }

  /** The fifth tutorial tells once of a Temple lost, and of a Workshop lost with what it made. */
  #loss(): TutorialMove | null {
    if (this.number !== FIFTH) {
      return null;
    }

    const lost: [string, boolean][] = [
      ['vortexdestroyed', this.standing('windvortex') === 0],
      [
        'factorydestroyed',
        this.#step >= 2
          && !['sunarcher', 'suncannon', 'sunblocker', 'windbattery'].every((t) => this.makes(t)),
      ],
    ];

    for (const [page, came] of lost) {
      if (came && !this.#told.has(page)) {
        this.#told.add(page);
        return { page };
      }
    }

    return null;
  }

  // --- what the steps ask

  *#own(): Generator<DeepReadonly<Building>> {
    for (const entity of this.world.entities.values()) {
      if (entity.kind === 'building' && entity.owner === this.me) {
        yield entity;
      }
    }
  }

  #is(type: string, what: string): boolean {
    return type === what || this.world.defs.get(type)?.cls === what;
  }

  saw(what: Event['what']): boolean {
    return this.#events.has(what);
  }

  storm(): number {
    return this.world.players.get(this.me)?.storm ?? 0;
  }

  /** Buildings of a type or a class the player has finished, those lost since included. */
  built(what: string): number {
    return [...this.#built.values()].filter((type) => this.#is(type, what)).length;
  }

  /** Finished units of a type that are his. */
  standing(type: string): number {
    return [...this.world.entities.values()].filter(
      (e) =>
        (e.kind === 'building' || e.kind === 'transport')
        && e.owner === this.me
        && e.type === type
        && (e.kind !== 'building' || e.rising === 0),
    ).length;
  }

  /** Units of these types that are the enemy's. */
  enemies(...types: string[]): number {
    return [...this.world.entities.values()].filter(
      (e) =>
        e.kind === 'building' && types.includes(e.type) && this.world.hostile(e.owner, this.me),
    ).length;
  }

  /** Whether a Workshop of his has the unit in production. */
  makes(type: string): boolean {
    return [...this.#own()].some((b) => b.slots.includes(type));
  }

  /** Whether a unit of the type or the class is selected. */
  picked(what: string): boolean {
    return this.#selected?.kind === 'building' && this.#is(this.#selected.type, what);
  }

  /** Whether a unit of his of this type has been hit. */
  underFire(type: string): boolean {
    return [...this.#own()].some((b) => b.type === type && b.rising === 0 && b.hp < b.hpMax);
  }

  reachesGeyser(): boolean {
    const joined = this.world.attachedGround(this.me);
    return (
      joined !== null
      && [...this.world.entities.values()].some(
        (e) => e.kind === 'geyser' && joined[this.world.at(e.x, e.y)] === 1,
      )
    );
  }

  reachesEnemy(): boolean {
    const joined = this.world.attachedGround(this.me);
    return joined !== null && [...this.#enemyGround].some((cell) => joined[cell] === 1);
  }

  /** Whether a finished unit of his stands on the enemy's island. */
  landed(type: string): boolean {
    return [...this.#own()].some(
      (b) => b.type === type && b.rising === 0 && this.#enemyGround.has(this.world.at(b.x, b.y)),
    );
  }

  /** Whether an enemy's Priest is in one of these states. The original waits for the event itself;
   * a pupil who is quicker than its page would wait for ever. */
  enemyIs(...states: DeepReadonly<Priest>['state'][]): boolean {
    return this.#enemies().some((id) => {
      const priest = this.world.priestOf(id);
      return priest !== undefined && states.includes(priest.state);
    });
  }

  /** An enemy's Priest has been Sacrificed. */
  enemyGone(): boolean {
    return this.#enemies().some((id) => this.world.players.get(id)?.alive === false);
  }

  /** A transport of his carries a Spell. */
  hasSpell(): boolean {
    return [...this.world.entities.values()].some(
      (e) => e.kind === 'transport' && e.owner === this.me && e.spell !== null,
    );
  }

  #enemies(): number[] {
    return [...this.world.players.keys()].filter((id) => this.world.hostile(id, this.me));
  }

  /** The island each enemy's Priest starts on: all the ground, no bridge, reached from his cell. */
  #islandOfEnemy(): Set<number> {
    const { world } = this;
    const cells = new Set<number>();
    const open = this.#enemies().flatMap((id) => {
      const priest = this.world.priestOf(id);
      return priest ? [[priest.x, priest.y] as const] : [];
    });

    for (let cell = open.pop(); cell; cell = open.pop()) {
      const [x, y] = cell;

      if (!world.inside(x, y) || world.terrain[world.at(x, y)] !== Terrain.Island) {
        continue;
      }

      if (cells.has(world.at(x, y))) {
        continue;
      }

      cells.add(world.at(x, y));
      open.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }

    return cells;
  }
}
