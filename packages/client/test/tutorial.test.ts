import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type Building,
  type Command,
  canProduce,
  isGround,
  PIECES,
  piecesIn,
  rotatePiece,
  TPS,
  type World,
} from '@netstorm/sim';
import { campaignOf } from '../src/game/campaign-data.js';
import { slimMaps, slimMissions, translateMissions, type Mission } from '../src/game/game-data.js';
import { priestBuilds } from '../src/ui/selected-model.js';
import { orderAt } from '../src/input/orders.js';
import { DEFAULT_OPTIONS } from '../src/game/options.js';
import { createMatchWorld, ME } from '../src/game/setup.js';
import { Tutorial } from '../src/game/tutorial.js';
import { defs, read } from './data.js';

const maps = slimMaps(read('maps'));
const english = translateMissions(read('missions'), read('missions.en'));
const missions = slimMissions(english, maps);
const HOLD_LIMIT = 600; // seconds a pupil may take over a step

/** The cells of the square of `reach` round (x, y), the nearest first. */
function around(x: number, y: number, reach: number): [number, number][] {
  const side = Array.from({ length: 2 * reach + 1 }, (_, i) => i - reach);
  return side
    .flatMap((dx) => side.map((dy): [number, number] => [dx, dy]))
    .sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
    .map(([dx, dy]) => [x + dx, y + dy]);
}

/** A pupil: plays a tutorial by commands, and notes the pages it brings up. */
class Pupil {
  readonly mission: Mission;
  readonly world: World;
  readonly tutorial: Tutorial;
  readonly pages: string[] = [];
  selected: number | null = null;
  #commands: Command[] = [];

  constructor(id: string) {
    this.mission = missions.find((entry) => entry.id === id)!;
    this.world = createMatchWorld(defs, maps, missions, { ...DEFAULT_OPTIONS, mission: id });
    const { number, allowed } = this.mission.tutorial!;
    this.tutorial = new Tutorial(number, allowed, this.world.view(), ME);
  }

  order(...commands: Command[]): void {
    this.#commands.push(...commands);
  }

  tick(): void {
    this.world.step(this.#commands.splice(0));

    for (const event of this.world.drainEvents()) {
      assert.ok(event.what !== 'rejected' || event.who !== ME, JSON.stringify(event.data));
      this.tutorial.note(event);
    }

    const move = this.tutorial.look(
      this.selected === null ? undefined : this.world.entities.get(this.selected),
    );

    if (move?.deselect) {
      this.selected = null;
    }

    if (move?.page) {
      assert.ok(this.mission.pages[move.page], `no page ${move.page}`);
      this.pages.push(move.page);
    }
  }

  /** Play on until a page comes, doing `work` each tick. */
  until(page: string, work: () => void = () => undefined): void {
    for (let t = 0; t < HOLD_LIMIT * TPS; t++) {
      if (this.pages.at(-1) === page) {
        return;
      }

      work();
      this.tick();
    }

    assert.fail(`${this.mission.id}: page ${page} never came; ${this.pages.join(' ')}`);
  }

  /** Left-click a unit, then a place or what stands there. */
  send(id: number, target: { id: number; x: number; y: number; fx?: number; fy?: number }): void {
    const [x, y] = [target.x + ((target.fx ?? 1) >> 1), target.y + ((target.fy ?? 1) >> 1)];
    const { world } = this;
    const given = orderAt(world, ME, world.entities.get(id)!, x, y, world.entities.get(target.id));
    assert.ok(given, 'no order for the click');
    this.order(given.command);
  }

  /** The enemy loses his units of these types. */
  rout(...types: string[]): void {
    for (const unit of this.world.buildingsOf(2).filter((b) => types.includes(b.type))) {
      this.order({ t: 'salvage', player: 2, target: unit.id });
    }
  }

  transport(type: string) {
    return [...this.world.entities.values()].find(
      (e) => e.kind === 'transport' && e.owner === ME && e.type === type,
    );
  }

  /** The names of what the Priest is offered to build. */
  offers(): string[] {
    return priestBuilds(this.world, ME, this.tutorial.denied).map((def) => def.id);
  }

  produce(...types: string[]): void {
    for (const type of types) {
      const shop = this.world
        .buildingsOf(ME)
        .find((b) => canProduce(this.world, { player: ME, workshop: b.id, type }) === null);
      assert.ok(shop, `no Workshop for ${type}`);
      assert.ok(!this.tutorial.denied.has(type), `${type} is not offered`);
      this.order({ t: 'produce', player: ME, workshop: shop.id, type });
      this.tick();
    }
  }

  mine(type: string): Building[] {
    return this.world.buildingsOf(ME).filter((b) => b.type === type && b.rising === 0);
  }

  /** Lay the piece in hand that comes nearest to (x, y), if any comes nearer than bridge does. */
  bridge(x: number, y: number): void {
    const { world } = this;
    const player = world.players.get(ME)!;
    const joined = world.attachedGround(ME);

    if (world.tick % 5 !== 0 || !piecesIn(player.hand) || !joined) {
      return;
    }

    const far = (cx: number, cy: number) => Math.hypot(cx - x, cy - y);
    const size = Math.sqrt(joined.length);
    let [nx, ny, near] = [0, 0, Infinity];

    for (const [i, on] of joined.entries()) {
      const d = far(i % size, Math.floor(i / size));

      if (on === 1 && isGround(world.terrain[i]) && d < near) {
        [nx, ny, near] = [i % size, Math.floor(i / size), d];
      }
    }

    const spots = around(nx, ny, 12);
    let best: { command: Extract<Command, { t: 'dropPiece' }>; d: number } | null = null;

    for (const [hand, piece, rot] of player.hand.flatMap((entry, h) =>
      entry ? [0, 1, 2, 3].map((r) => [h, entry.piece, r] as const) : [],
    )) {
      const cells = rotatePiece(PIECES[piece]!, rot);

      for (const [px, py] of spots) {
        const command = { t: 'dropPiece', player: ME, hand, x: px, y: py, rot } as const;
        const d = Math.min(...cells.map(([cx, cy]) => far(px + cx, py + cy)));

        if (d < (best?.d ?? Infinity) && world.canDropPiece(command) === null) {
          best = { command, d };
        }
      }
    }

    if (best) {
      this.order(best.command);
    }
  }

  /** Build a unit as near to (x, y) as it can be; false if there is nowhere. */
  build(type: string, x: number, y: number, reach = 40): boolean {
    for (const [px, py] of around(x, y, reach)) {
      const command = { t: 'build', player: ME, type, x: px, y: py } as const;

      if (this.world.canBuild(command) === null) {
        this.order(command);
        return true;
      }
    }

    return false;
  }
}

test('the campaign opens on the lessons, at every difficulty', () => {
  const [first, training, ...others] = campaignOf(english);
  assert.equal(first!.name, 'Early Missions');
  assert.equal(first!.difficulty, null);
  assert.deepEqual(
    first!.missions.map(({ id, after }) => [id, after]),
    [1, 2, 3, 4, 5, 6].map((n) => [`tutorial${n}`, n > 1 ? [`tutorial${n - 1}`] : []]),
  );
  // The players' own: seven open from the start, the war once six are done, and a secret one that
  // only another mission leads to.
  assert.equal(training!.name, 'Priest Training');
  assert.equal(training!.difficulty, null);
  assert.deepEqual(
    training!.missions.map(({ after }) => after.length),
    [0, 0, 0, 0, 0, 0, 0, 6, 1],
  );
  assert.deepEqual(training!.missions[8], { id: 'bc9ssun_bars76', after: ['bc9ssun_bars76'] });
  assert.ok(others.every((chapter) => chapter.difficulty !== null));
});

test('the Priests of a tutorial have a quarter of their hit points, those of a mission all', () => {
  const health = (id: string) =>
    [ME, 2].map((side) => {
      const { hp, hpMax } = new Pupil(id).world.priestOf(side) ?? { hp: 0, hpMax: 0 };
      return [hp, hpMax];
    });
  assert.deepEqual(health('tutorial3'), [
    [25, 25],
    [25, 25],
  ]);
  const mission = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS);
  assert.equal(mission.priestOf(ME)!.hpMax, 100);
});

test('the first tutorial: bridge, a geyser, Storm Power', () => {
  const pupil = new Pupil('tutorial1');
  const { world, tutorial } = pupil;
  assert.equal(tutorial.page, 'a.');
  assert.equal(tutorial.bridges, false);
  const geysers = () => [...world.entities.values()].filter((e) => e.kind === 'geyser');
  assert.equal(geysers().length, 0);
  tutorial.wentHome = true;
  pupil.until('b.');
  assert.equal(tutorial.bridges, true);
  const east = () => pupil.bridge(200, 40);
  pupil.until('c.', east);
  assert.equal(geysers().length, 0);
  pupil.until('d.', east);
  // They come up round the home island as the pupil is told of them.
  assert.equal(geysers().length, 3);
  const temple = world.templeOf(ME)!;
  const near = geysers().sort(
    (a, b) =>
      Math.hypot(a.x - temple.x, a.y - temple.y) - Math.hypot(b.x - temple.x, b.y - temple.y),
  )[0]!;
  pupil.until('e.', () => pupil.bridge(near.x, near.y));
  pupil.order({ t: 'collect', player: ME, transport: world.priestOf(ME)!.id, geyser: near.id });
  pupil.until('f.');
  pupil.until('g.');
  assert.equal(pupil.mission.pages['g.']!.done, true);
});

test('the second tutorial: a Temple, a Workshop, Sun Disc Throwers, salvage', () => {
  const pupil = new Pupil('tutorial2');
  const { world, tutorial } = pupil;
  const priest = world.priestOf(ME)!;
  // The Workshop is not offered before its step, nor the Temples of the other Furies at all.
  assert.deepEqual(pupil.offers(), ['windvortex']);
  assert.ok(pupil.build('windvortex', priest.x, priest.y));
  pupil.until('b.');
  assert.deepEqual(pupil.offers(), ['sunfactory']);
  assert.ok(pupil.build('sunfactory', priest.x, priest.y));
  pupil.until('c.');
  // He picks the Temple in place of the Workshop, and is told so.
  pupil.selected = world.templeOf(ME)!.id;
  pupil.until('notvortex');
  assert.equal(pupil.selected, null);
  pupil.produce('sunarcher');
  pupil.until('d.');

  const more = () => {
    if (world.tick % (10 * TPS) === 0) {
      pupil.build('sunarcher', priest.x, priest.y);
    }
  };
  pupil.until('e.', more);
  pupil.until('f.', more);
  pupil.selected = world.templeOf(ME)!.id;
  pupil.until('g.');
  assert.equal(tutorial.salvage, false);
  pupil.until('h.', more);
  assert.equal(tutorial.salvage, true);
  pupil.order({ t: 'salvage', player: ME, target: pupil.mine('sunarcher')[0]!.id });
  pupil.until('i.');
});

test('the third tutorial: the way to the enemy, Energy, his Priest', () => {
  const pupil = new Pupil('tutorial3');
  const { world, tutorial } = pupil;
  const [priest, enemy] = [world.priestOf(ME)!, world.priestOf(2)!];
  // `aiNoTemple`: his island is nobody's.
  assert.equal(world.templeOf(2), undefined);
  assert.equal(world.owner[world.at(enemy.x, enemy.y)], 0);
  const geyser = [...world.entities.values()]
    .filter((e) => e.kind === 'geyser')
    .sort(
      (a, b) =>
        Math.hypot(a.x - priest.x, a.y - priest.y) - Math.hypot(b.x - priest.x, b.y - priest.y),
    )[0]!;
  assert.ok(pupil.build('sunwalker', priest.x, priest.y));
  let sent = false;
  pupil.until('b.', () => {
    const golem = pupil.transport('sunwalker');
    const reached = world.attachedGround(ME)?.[world.at(geyser.x, geyser.y)] === 1;

    if (!reached) {
      pupil.bridge(geyser.x, geyser.y);
    } else if (golem && !sent) {
      sent = true;
      pupil.send(golem.id, geyser);
    }
  });
  pupil.until('c.', () => pupil.bridge(enemy.x, enemy.y));
  pupil.produce('sunarcher');
  pupil.until('d.');
  assert.ok(tutorial.denied.has('raincannon'));
  pupil.produce('windbattery');
  pupil.until('e.');
  // A line of Generators to the other island, then Sun Disc Throwers by the Priest.
  const attack = () => {
    if (world.tick % (9 * TPS) === 0 && !pupil.build('sunarcher', enemy.x, enemy.y, 4)) {
      pupil.build('windbattery', enemy.x, enemy.y, 60);
    }

    // Spurs off the bridge: a Generator stands at the end of one, never at its side.
    pupil.bridge(enemy.x + 15, priest.y + 10 + ((world.tick / 50) % 4) * 8);
  };
  pupil.until('f.', attack);
  pupil.until('g.', attack);
  const golem = pupil.transport('sunwalker')!;

  if ('carrying' in golem && golem.carrying) {
    pupil.order({ t: 'dropCargo', player: ME, transport: golem.id });
    pupil.tick();
  }

  pupil.send(golem.id, enemy);
  pupil.until('h.');
});

test('the fourth tutorial: Cannons, an upgrade, the Altar and the Sacrifice', () => {
  const pupil = new Pupil('tutorial4');
  const { world, tutorial } = pupil;
  const [priest, enemy] = [world.priestOf(ME)!, world.priestOf(2)!];
  pupil.produce('sunarcher', 'windbattery');
  pupil.until('b.');
  assert.ok(tutorial.denied.has('suncannon'));
  pupil.rout('suncannon');
  pupil.until('c.');
  world.players.get(ME)!.storm = 9000;
  pupil.order({ t: 'upgradeWorkshop', player: ME, workshop: pupil.mine('sunfactory')[0]!.id });
  pupil.until('d.', () => {
    const shop = pupil.mine('sunfactory')[0];

    if (shop && !shop.slots.includes('suncannon') && shop.upgrades > 0) {
      pupil.produce('suncannon');
    }
  });
  pupil.rout('sunarcher');
  pupil.until('e.');
  assert.ok(!pupil.offers().includes('altar'));
  enemy.hp = 1;
  enemy.state = 'down';
  assert.ok(pupil.build('sunwalker', priest.x, priest.y));
  pupil.tick();
  const golem = pupil.transport('sunwalker')!;
  [golem.x, golem.y] = [enemy.x, enemy.y + 1];
  pupil.until('f.', () => {
    if (enemy.state === 'down' && world.tick % TPS === 0) {
      pupil.order({ t: 'capturePriest', player: ME, transport: golem.id, target: enemy.id });
    }
  });
  assert.ok(pupil.offers().includes('altar'));
  assert.ok(pupil.build('altar', priest.x, priest.y));
  pupil.until('g.');
  const altar = pupil.mine('altar')[0]!;
  [golem.x, golem.y] = [altar.x - 1, altar.y];
  pupil.send(golem.id, altar);
  // He built the Altar and stands by it still, so he sets about the rite by himself.
  pupil.until('h.');
  pupil.until('i.');
  assert.equal(world.players.get(2)!.alive, false);
});

test('the fifth tutorial: a Stone Tower under fire, a second Workshop, a Spell', () => {
  const pupil = new Pupil('tutorial5');
  const { world, tutorial } = pupil;
  const priest = world.priestOf(ME)!;
  const player = world.players.get(ME)!;
  assert.ok(world.templeOf(2));
  pupil.produce('sunblocker');
  const cannon = world.buildingsOf(2).find((b) => b.type === 'thundercannon')!;
  const temple = world.templeOf(ME)!;
  pupil.until('b.', () => {
    if (world.tick % (9 * TPS) === 0) {
      pupil.build('sunblocker', cannon.x, temple.y + temple.fy, 12);
    }
  });
  player.storm = 9000;
  assert.ok(pupil.build('sunfactory', priest.x, priest.y));
  pupil.until('c.', () => {
    const made = pupil.mine('sunfactory').flatMap((b) => b.slots);
    const next = ['sunarcher', 'suncannon', 'windbattery'].find((type) => !made.includes(type));
    const room = pupil.mine('sunfactory').some((b) => b.slots.length < 2);

    if (next && room) {
      pupil.produce(next);
    }
  });
  // A look at the Whirlibase is enough.
  pupil.selected = world.buildingsOf(2).find((b) => b.type === 'sunaviary')!.id;
  pupil.until('d.');
  assert.equal(pupil.selected, null);
  pupil.rout('thundercannon', 'sunaviary');
  pupil.until('e.');
  assert.ok(pupil.build('sunwalker', priest.x, priest.y));
  pupil.tick();
  const golem = pupil.transport('sunwalker')!;
  const stone = [...world.entities.values()].find((e) => e.kind === 'obelisk')!;
  [golem.x, golem.y] = [stone.x, stone.y + 1];
  pupil.send(golem.id, stone);
  pupil.until('f.');
  assert.equal(tutorial.page, 'f.');
  world.players.get(2)!.alive = false; // Sacrificed
  pupil.until('g.');
  // His Temple is lost: he is told of it, whatever his step.
  pupil.order({ t: 'salvage', player: ME, target: temple.id });
  pupil.until('vortexdestroyed');
});

test('the sixth tutorial: an Air Ship, a Crossbow, the guns of the enemy', () => {
  const pupil = new Pupil('tutorial6');
  const { world, tutorial } = pupil;
  const priest = world.priestOf(ME)!;
  // "You don't have Golems for this Mission."
  assert.ok(tutorial.denied.has('sunwalker'));
  assert.deepEqual(pupil.offers(), ['windfactory']);
  assert.ok(pupil.build('windfactory', priest.x, priest.y));

  while (!pupil.mine('windfactory').length) {
    pupil.tick();
  }

  pupil.produce('windbattery', 'windballoon');
  assert.ok(pupil.build('windbattery', priest.x, priest.y));
  pupil.until('b.', () => {
    if (world.tick % (9 * TPS) === 0 && !pupil.transport('windballoon')) {
      pupil.build('windballoon', priest.x, priest.y);
    }
  });
  const ship = pupil.transport('windballoon')!;
  const geyser = [...world.entities.values()]
    .filter((e) => e.kind === 'geyser')
    .sort(
      (a, b) =>
        Math.hypot(a.x - priest.x, a.y - priest.y) - Math.hypot(b.x - priest.x, b.y - priest.y),
    )[0]!;
  pupil.send(ship.id, geyser);
  pupil.until('c.');
  world.players.get(ME)!.storm = 9000;
  pupil.order({ t: 'upgradeWorkshop', player: ME, workshop: pupil.mine('windfactory')[0]!.id });
  pupil.until('d.', () => {
    const shop = pupil.mine('windfactory')[0];

    if (shop && shop.upgrades > 0 && !shop.slots.includes('windarcher')) {
      pupil.produce('windarcher');
    }
  });
  pupil.until('e.', () => {
    if (world.tick % (9 * TPS) === 0 && !pupil.mine('windarcher').length) {
      pupil.build('windarcher', priest.x, priest.y);
    }
  });
  pupil.rout('thundercannon', 'sunaviary', 'sunarcher');
  pupil.until('f.');
  assert.equal(pupil.mission.pages['f.']!.done, true);
});
