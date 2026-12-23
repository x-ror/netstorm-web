import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  assertWorldInvariants,
  battleSides,
  createMission,
  generateMap,
  giftsOf,
  loadDefs,
  MULTIPLAYER_TECH,
  Rng,
  World,
  type Command,
} from '../src/index.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);
const UNITS = [...defs.keys()];
const SIDES = battleSides(3, 'free').map(({ id }) => id);
const FURIES = ['wind', 'rain', 'thunder'] as const;
const SECONDS = 90;

/** A battle of sides that know everything and are rich, whose players press whatever comes to hand:
 * commands from strangers over the network need not make sense either. */
function randomBattle(
  seed: number,
  spells: 'none' | 'obelisks' | 'prayer',
): Record<string, number> {
  const rng = new Rng(seed);
  const pick = <T>(from: readonly T[]): T => from[rng.int(from.length)]!;
  const map = generateMap(seed, {
    sides: SIDES.map((id, i) => ({ id, theme: FURIES[i]! })),
  });
  const world = createMission(
    defs,
    seed,
    map,
    (id) => ({
      name: `S${id}`,
      theme: FURIES[SIDES.indexOf(id)]!,
      storm: 30_000,
      tech: [...MULTIPLAYER_TECH, ...UNITS],
    }),
    { multiplayer: { spells, breakable: true } },
  );
  const happened: Record<string, number> = {};

  /** One player's command: of his own units, somewhere about them. */
  function order(player: number): Command {
    const all = [...world.entities.values()];
    const own = all.filter((e) => 'owner' in e && e.owner === player);
    const at = pick(own.length ? own : all);
    const about = (cells: number) => ({
      x: Math.round(at.x) + rng.int(2 * cells + 1) - cells,
      y: Math.round(at.y) + rng.int(2 * cells + 1) - cells,
    });
    const idOf = (kind: string, from = own) => pick(from.filter((e) => e.kind === kind))?.id ?? 1;
    const transport = idOf('transport');
    const building = pick(own.filter((e) => e.kind === 'building'));
    const slots = building?.kind === 'building' ? building.slots : [];
    /** The first of a few places the rules allow, or the last one tried. */
    const placed = <T extends Command>(make: () => T, allowed: (command: T) => boolean): T => {
      let command = make();

      for (let tries = 0; tries < 30 && !allowed(command); tries++) {
        command = make();
      }

      return command;
    };
    const build = (type: string) =>
      placed(
        () => ({ t: 'build' as const, player, type, ...about(13), facing: pick([0, 1, 2, 3]) }),
        (command) => world.canBuild(command) === null,
      );
    const drop = () =>
      placed(
        () => ({
          t: 'dropPiece' as const,
          player,
          hand: rng.int(6),
          ...about(13),
          rot: rng.int(4),
        }),
        (command) => world.canDropPiece(command) === null,
      );
    return pick<() => Command>([
      drop,
      drop,
      drop,
      () => build(pick(UNITS)),
      () => build(pick(slots.length ? slots : ['sunwalker'])),
      () => build(pick(['sunfactory', 'windfactory', 'rainfactory', 'altar', 'outpost'])),
      () => ({ t: 'produce', player, workshop: building?.id ?? 1, type: pick(UNITS) }),
      () => ({ t: 'upgradeWorkshop', player, workshop: building?.id ?? 1 }),
      () => ({ t: 'collect', player, transport, geyser: idOf('geyser', all) }),
      () => ({ t: 'pickupCrystal', player, transport, crystal: idOf('crystal', all) }),
      () => ({ t: 'moveTransport', player, transport, ...about(25) }),
      () => ({ t: 'movePriest', player, ...about(15) }),
      () => ({ t: 'capturePriest', player, transport, target: idOf('priest', all) }),
      () => ({ t: 'dropCargo', player, transport }),
      () => ({ t: 'salvage', player, target: rng.int(5) ? 1 : (building?.id ?? 1) }),
      () => ({ t: 'meltdown', player, target: idOf('building') }),
      () => ({ t: 'takeSpell', player, transport, obelisk: pick(all).id }),
      () => ({ t: 'castSpell', player, transport }),
      () => ({ t: 'pray', player, spell: pick(UNITS) }),
      () => ({ t: 'sendStorm', player, to: pick(SIDES), amount: 1 + rng.int(300) }),
      () => ({ t: 'alliance', player, to: pick(SIDES), wish: rng.int(2) > 0 }),
      () => ({
        t: 'altarGift',
        player,
        altar: building?.id ?? 1,
        gift: pick(['storm', 'upgrade', 'rank', ...giftsOf(world, { upgrades: rng.int(3) })]),
      }),
    ])();
  }

  while (world.tick < SECONDS * 10 && world.winner === null) {
    // Now and then a Priest is wounded, or he would never fall by such play.
    const priest = rng.int(200) === 0 ? world.priestOf(pick(SIDES)) : undefined;

    if (priest?.state === 'normal') {
      priest.hp = 1;
    }

    world.step(SIDES.map(order));

    for (const { what } of world.drainEvents()) {
      happened[what] = (happened[what] ?? 0) + 1;
    }

    if (world.tick % 10 === 0) {
      assertWorldInvariants(world);
    }
  }

  const copy = World.fromSnapshot(JSON.parse(JSON.stringify(world.snapshot())));
  assert.equal(copy.hash(), world.hash());
  return happened;
}

test('whatever the players press, the world stays whole', () => {
  const battles = (['none', 'obelisks', 'prayer'] as const).map((spells, seed) =>
    randomBattle(seed + 1, spells),
  );

  // Not all of it was refused.
  for (const what of ['bridge', 'build', 'salvaged', 'priest down']) {
    assert.ok(
      battles.some((happened) => (happened[what] ?? 0) > 0),
      `no ${what} in any battle`,
    );
  }
});
