import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiMove, loadDefs, TPS, World } from '../src/index.js';
import { castingSpot, prayerFor, worthCasting } from '../src/ai/spells.js';
import { prayable } from '../src/rules/spells.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);
const DECIMATION = defs.get('bombexplodelarge')!;

/** A side that is played, 2, on ground it shares with an idle one, and its Golem with a Spell. */
function mk(spell: string) {
  const world = new World(defs, 42);
  world.addPlayer(1, 'Idle', 'wind', 0, []);
  world.addPlayer(2, 'AI', 'rain', 5000, []);
  world.addIsland(0, 0, 120, 60, 2);
  world.spawnBuilding('rainvortex', 2, 10, 20);
  world.addPriest(2, 15, 20);
  const golem = world.spawnTransport('sunwalker', 2, 20, 20);
  golem.spell = spell;
  const order = () =>
    aiMove(world.view(), { player: 2 })
      .filter((c) => 'transport' in c && c.transport === golem.id)
      .at(-1);
  return { world, golem, order };
}

test('the AI takes a Spell to where it is worth its price, and casts it there', () => {
  const { world, golem, order } = mk('bombexplodelarge');
  // Three Sun Blockers: barriers that shoot at nobody.
  const foes = [0, 1, 2].map((i) => world.spawnBuilding('sunblocker', 1, 60, 16 + 3 * i));
  assert.ok(foes.reduce((sum, b) => sum + world.def(b.type).cost, 0) >= DECIMATION.cost);
  const go = order();
  assert.ok(go?.t === 'moveTransport');
  assert.ok(go.x > golem.x);
  assert.ok(worthCasting(world.view(), 2, { id: golem.id, x: go.x, y: go.y }, DECIMATION));
  // The next move leaves it to its way.
  assert.equal(world.execute(go).ok, true);
  assert.equal(order(), undefined);
  golem.path = [];
  [golem.x, golem.y] = [go.x, go.y];
  assert.deepEqual(order(), { t: 'castSpell', player: 2, transport: golem.id });
  // Not without the Storm Power for it.
  world.players.get(2)!.storm = DECIMATION.cost - 1;
  assert.notEqual(order()?.t, 'castSpell');
});

test('a Spell is not spent on what is cheaper than it, nor where the own side loses more', () => {
  const { world, golem } = mk('bombexplodelarge');
  const everywhere = () => castingSpot(world.view(), 2, golem, DECIMATION, () => 0);
  assert.equal(everywhere(), null);
  world.spawnBuilding('sunblocker', 1, 60, 20);
  assert.equal(everywhere(), null);
  world.spawnBuilding('sunblocker', 1, 60, 23);
  world.spawnBuilding('sunblocker', 1, 60, 17);
  assert.ok(everywhere());

  // Its own guns all round the enemy's: twice what they cost is counted against it.
  for (const [x, y] of [57, 63].flatMap((gx) => [14, 17, 20, 23, 26].map((gy) => [gx, gy]))) {
    world.spawnBuilding('suncannon', 2, x!, y!);
  }

  assert.equal(everywhere(), null);
});

test('a Spell is not carried where its bearer would not live to cast it', () => {
  const { world, golem, order } = mk('bombexplodelarge');

  for (const y of [14, 17, 20, 23]) {
    world.spawnBuilding('sunarcher', 1, 60, y); // Disc Throwers, that reach farther than the Spell
  }

  golem.hp = 1;
  assert.notEqual(order()?.t, 'moveTransport');
  golem.hpMax = 100_000;
  golem.hp = golem.hpMax;
  assert.equal(order()?.t, 'moveTransport');
});

test('what a Spell spares does not count against it', () => {
  const { world } = mk('bombexplodelarge');
  const near = { id: 0, x: 62, y: 20 };
  [17, 20, 23].forEach((y) => world.spawnBuilding('sunblocker', 1, 60, y));
  const worth = (spell: string) => worthCasting(world.view(), 2, near, world.def(spell));
  assert.ok(worth('bombexplodelarge'));
  // Its own Priest stands by: a blast leaves him be, falling rock does not.
  const priest = world.priestOf(2)!;
  [priest.x, priest.y] = [64, 20];
  assert.ok(worth('bombexplodelarge'));
  world.spawnBuilding('sunblocker', 1, 56, 20);
  assert.ok(!worth('bombmeteor'));
  // Treason takes nothing from who casts it.
  [14, 17, 20, 23, 26].forEach((y) => world.spawnBuilding('suncannon', 1, 66, y));
  assert.ok(worth('bombtreason'));
  [17, 20, 23].forEach((y) => world.spawnBuilding('suncannon', 2, 63, y));
  assert.ok(worth('bombtreason'));
});

test('a Heal is taken to the own Priest who lies with no Temple to get him up', () => {
  const { world, golem, order } = mk('bombheal');
  world.entities.delete(world.templeOf(2)!.id);
  const priest = world.priestOf(2)!;
  [priest.x, priest.y] = [70, 20];
  assert.equal(order(), undefined, 'he is whole');
  priest.hp = 1;
  world.step();
  assert.equal(priest.state, 'down');
  const go = order();
  assert.ok(go?.t === 'moveTransport' && go.x > 60, JSON.stringify(go));
  [golem.x, golem.y] = [go.x, go.y];
  const cast = order();
  assert.ok(cast?.t === 'castSpell');
  world.step([cast]);

  for (let i = 0; i < 5 * TPS; i++) {
    world.step();
  }

  assert.equal(priest.state, 'normal');
});

test('a Priest prays for what would help him where he stands, or keeps flyers ready', () => {
  const { world } = mk('bombexplodelarge');
  world.multiplayer = true;
  const priest = world.priestOf(2)!;
  const choice = (storm: number) =>
    prayerFor(world.view(), 2, priest, prayable(world.view()), storm);
  assert.equal(choice(5000), 'bombspecialone', 'the Devastation, where nothing else is offered');
  world.spells = 'prayer';
  assert.equal(choice(5000), 'bombiiitwister');
  assert.equal(choice(1200), 'bombtwister');
  assert.equal(choice(500), null, 'nothing he could well afford');
  // His Temple is hurt.
  const temple = world.templeOf(2)!;
  temple.hp = Math.floor(temple.hpMax / 4);
  [priest.x, priest.y] = [temple.x + 4, temple.y + 4];
  assert.equal(choice(5000), 'bombheal');
});
