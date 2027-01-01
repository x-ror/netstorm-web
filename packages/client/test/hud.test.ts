import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { giftsOf, type World } from '@netstorm/sim';
import { createMatchWorld, createNetWorld, ENEMY, ME } from '../src/game/setup.js';
import { DEFAULT_OPTIONS, normalizeOptions, settingsOf } from '../src/game/options.js';
import { contract } from '../src/ui/contracts.js';
import { Counter } from '../src/ui/counter.js';
import { createUiState, placeable } from '../src/input/ui-state.js';
import { describeEvent } from '../src/ui/messages.js';
import { setLocale } from '../src/paraglide/runtime.js';
import { ai_log_copied, menu_range_option } from '../src/paraglide/messages.js';
import { hudModel } from '../src/ui/hud-model.js';
import { iconOf } from '../src/ui/icons.js';
import { defs, maps, missions } from './data.js';

test('the Production Window offers buildings and transports, not flyers', () => {
  assert.ok(placeable(defs.get('suncannon')!));
  assert.ok(placeable(defs.get('windbattery')!));
  assert.ok(placeable(defs.get('windwalker')!));
  assert.ok(placeable(defs.get('sunwalker')!));
  assert.ok(placeable(defs.get('sunballoon')!));
  assert.ok(!placeable(defs.get('sunflyer')!));
  assert.ok(!placeable(defs.get('geyser')!));
});

test('the Storm Power on the panel rolls to its new amount as on the recordings', () => {
  const counter = new Counter(3100);
  const seen: number[] = [];

  // A Golem's 400: one step of a hundred, 27 of ten, 30 of one, at 110 a second.
  for (let step = 0; step < 58; step++) {
    assert.ok(counter.advance(2700, 1000 / 110 + 1e-6));
    seen.push(counter.shown);
  }

  assert.deepEqual(
    [seen[0], seen[1], seen[27], seen[28], seen.at(-1)],
    [3000, 2990, 2730, 2729, 2700],
  );
  assert.equal(counter.advance(2700, 1000), false);
  // Upwards alike, however long the frame; never past the amount.
  assert.ok(counter.advance(2900, 5000));
  assert.equal(counter.shown, 2900);
});

test('Storm Power is yellow from 2000 down, red from 1000, and blinks five times when it is short', () => {
  const levels = [2001, 2000, 1001, 1000, 0].map((amount) => new Counter(amount).level);
  assert.deepEqual(levels, ['plenty', 'low', 'low', 'very low', 'very low']);

  const counter = new Counter(300);
  assert.equal(counter.out, false);
  counter.blink();
  let flips = 0;

  for (let ms = 0; ms < 2000; ms += 10) {
    flips += Number(counter.advance(300, 10));
  }

  assert.deepEqual([flips, counter.out, counter.shown], [10, false, 300]);
});

test('the log speaks of the local player and hides the enemy routine', () => {
  const world = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS);
  const view = world.view();
  const refused = describeEvent(view, ME, {
    tick: 1,
    what: 'rejected',
    who: ME,
    data: { cmd: 'build', err: 'no energy' },
  });
  assert.deepEqual(refused, { text: 'Будівництво: бракує енергії поруч', tone: 'bad' });
  assert.equal(
    describeEvent(view, ME, { tick: 1, what: 'build', who: ENEMY, data: { id: 9, type: 'x' } }),
    null,
  );
  assert.equal(
    describeEvent(view, ME, {
      tick: 1,
      what: 'destroyed',
      who: ENEMY,
      data: { id: 9, type: 'suncannon' },
    })?.text,
    'Знищено у ворога: Сонячна гармата',
  );
  const sacrifice = (who: number, victim: number, me = ME) =>
    describeEvent(view, me, {
      tick: 1,
      what: 'sacrifice',
      who,
      data: { victim, altar: 9, gift: 'storm' },
    });
  assert.match(sacrifice(ME, ENEMY)!.text, /^Ви принесли в жертву жерця/);
  assert.match(sacrifice(ENEMY, ME)!.text, /^Вашого жерця принесено в жертву/);
  assert.match(sacrifice(ENEMY, ME, 3)!.text, /у жертву принесено жерця/);
});

test('the interface has every message in English too, and speaks it once chosen', () => {
  const [uk, en] = ['uk', 'en'].map((locale) =>
    Object.keys(
      JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8')),
    ),
  );
  assert.deepEqual(en, uk);
  const view = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS).view();
  const refused = {
    tick: 1,
    what: 'rejected',
    who: ME,
    data: { cmd: 'build', err: 'no energy' },
  } as const;

  try {
    setLocale('en', { reload: false });
    assert.equal(describeEvent(view, ME, refused)?.text, 'Build: not enough energy nearby');
  } finally {
    setLocale('uk', { reload: false });
  }
});

test('Ukrainian range and log counts use the correct noun forms, including teens', () => {
  for (const [count, cells, lines] of [
    [0, 'клітинок', 'рядків'],
    [1, 'клітинка', 'рядок'],
    [2, 'клітинки', 'рядки'],
    [5, 'клітинок', 'рядків'],
    [11, 'клітинок', 'рядків'],
    [14, 'клітинок', 'рядків'],
    [21, 'клітинка', 'рядок'],
    [22, 'клітинки', 'рядки'],
    [112, 'клітинок', 'рядків'],
  ] as const) {
    const option = menu_range_option({ name: 'Радіус', cells: count }, { locale: 'uk' });
    const log = ai_log_copied({ lines: count }, { locale: 'uk' });
    assert.ok(option.endsWith(`${count} ${cells}`), option);
    assert.ok(log.endsWith(`${count} ${lines}`), log);
  }
});

test('the HUD is built as plain data from the world and the tool in hand', () => {
  const world = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS);
  const ui = createUiState();
  const atlas = {
    atlases: ['atlas.png'],
    frames: {
      'suncannon:1': [0, 10, 20, 44, 41],
      'slot:sunarcher:32': [0, 0, 0, 39, 26, -42, -25],
      'slot:sunarcher:0': [0, 50, 0, 20, 14, -27, -33],
    },
  };
  const player = world.players.get(ME)!;
  player.storm = 300;
  player.hand = [{ piece: 1, age: 0 }];
  const model = hudModel(world.view(), ME, ui, atlas);
  assert.equal(model.slots.length, world.bridgeSlots);
  assert.deepEqual(
    model.slots.map((slot) => slot.piece !== null),
    [true, false, false, false, false, false],
  );
  assert.ok(model.slots[0]!.cracked);
  // The Production Window holds what something makes: the Temple's Golem, not the Sun Cannon
  // the player knows but has no Workshop for. The Golem is too dear at 300 Storm Power.
  ui.tool = { kind: 'build', type: 'sunwalker' };
  const units = hudModel(world.view(), ME, ui, atlas).units;
  assert.ok(!units.some((card) => card.id === 'suncannon'));
  const golem = units.find((card) => card.id === 'sunwalker');
  // "Energy to Build": a Golem needs one of any.
  assert.deepEqual(golem?.energy, ['sun']);
  assert.deepEqual(
    [golem?.poor, golem?.short, golem?.active, golem?.facing],
    [true, true, true, null],
  );
  // The Temple, selected: its owner's side and a full health bar.
  ui.selected = world.templeOf(ME)!.id;
  const selected = hudModel(world.view(), ME, ui, atlas).selected!;
  assert.deepEqual(
    [selected.owner?.side, selected.hp?.band, selected.hp?.share],
    ['own', 'high', 1],
  );
  // A unit's icon is cut out of the atlas, enlarged by whole steps only.
  assert.deepEqual(iconOf(atlas, 'suncannon', 40), {
    width: 44,
    height: 41,
    layers: [
      {
        left: 0,
        top: 0,
        width: 44,
        height: 41,
        background: 'url(atlas.png) -10px -20px',
      },
    ],
    scale: 40 / 44,
  });
  // The Sun Disc Thrower is its base with the thrower laid over it about their hot spot.
  assert.deepEqual(
    iconOf(atlas, 'sunarcher', 40)?.layers.map((l) => [l.left, l.top]),
    [
      [0, 8],
      [15, 0],
    ],
  );
  assert.deepEqual(
    [iconOf(atlas, 'sunarcher', 40)?.width, iconOf(atlas, 'sunarcher', 40)?.height],
    [39, 34],
  );
  assert.equal(iconOf(atlas, 'nosuchunit', 40), null);
});

test('a component missing a function its contract promises fails at mount', () => {
  const hud = { update() {}, addLog() {}, showPage() {} };
  assert.throws(
    () => contract('Hud', hud as never, ['update', 'addLog', 'showPage', 'hidePage']),
    /Hud\.svelte does not export hidePage\(\)/,
  );
  assert.equal(contract('Hud', hud, ['update', 'addLog']), hud);
});

test("the menu of another side's unit offers to send it Storm Power", () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const, storm: 700 };
  const ui = createUiState(ME);
  const offered = (world: ReturnType<typeof createMatchWorld>, owner: number) => {
    ui.selected = world.templeOf(owner)!.id;
    return hudModel(world.view(), ME, ui, { atlases: [], frames: {} }).selected!.send;
  };
  const world = createMatchWorld(defs, maps, missions, opts);
  world.players.get(ME)!.storm = 700;
  assert.equal(offered(world, ME), null);
  assert.deepEqual(offered(world, ENEMY), {
    to: ENEMY,
    amounts: [
      { amount: 200, short: false },
      { amount: 600, short: false },
      { amount: 1000, short: true },
    ],
    all: 700,
  });
  const line = (me: number) =>
    describeEvent(world.view(), me, {
      tick: 1,
      what: 'storm sent',
      who: ENEMY,
      data: { to: ME, amount: 600 },
    });
  assert.equal(line(ME)?.tone, 'good');
  assert.match(line(ME)!.text, /^Отримано 600 Буресили: /);
  assert.match(line(ENEMY)!.text, /^Надіслано 600 Буресили: /);
  assert.equal(line(3), null);
  // Not where the option forbids it, nor in a mission.
  assert.equal(
    offered(createMatchWorld(defs, maps, missions, { ...opts, sending: 'no' }), ENEMY),
    null,
  );
  const mission = createMatchWorld(defs, maps, missions, { ...DEFAULT_OPTIONS, mode: 'mission' });
  assert.equal(mission.sending, false);
});

test("the menu of another player's unit asks for an alliance, agrees to it and breaks it", () => {
  const seats = [1, 2, 3].map((id) => ({
    id,
    name: `Player ${id}`,
    theme: 'wind' as const,
    known: [],
    altarLevel: 1,
    rank: 0,
  }));
  const battle = (raw: Parameters<typeof normalizeOptions>[0]) =>
    createNetWorld(defs, seats, settingsOf(normalizeOptions({ seed: 77, ...raw }, [])));
  const step = (world: ReturnType<typeof battle>, me: number, owner: number) => {
    const ui = createUiState(me);
    ui.selected = world.templeOf(owner)!.id;
    return hudModel(world.view(), me, ui, { atlases: [], frames: {} }).selected!.pact?.step;
  };
  const world = battle({ breakable: 'yes' });
  assert.deepEqual([step(world, 1, 2), step(world, 1, 1)], ['ask', undefined]);
  world.apply({ t: 'alliance', player: 1, to: 2, wish: true });
  assert.deepEqual(
    [step(world, 1, 2), step(world, 2, 1), step(world, 3, 1)],
    ['asked', 'agree', 'ask'],
  );
  world.apply({ t: 'alliance', player: 2, to: 1, wish: true });
  assert.deepEqual([step(world, 1, 2), step(world, 2, 1)], ['break', 'break']);
  // Everybody is told of an alliance, but only the two of the request.
  const [asked, made] = world.drainEvents().filter(({ what }) => what.startsWith('alliance'));
  const line = (me: number, event: typeof asked) => describeEvent(world.view(), me, event!);
  assert.deepEqual(line(3, made), { text: 'Тепер союзники: Player 2 і Player 1', tone: 'good' });
  assert.equal(line(2, asked)!.text, 'Player 1 пропонує союз');
  assert.equal(line(3, asked), null);

  // Not where the options forbid it, nor to the computer.
  assert.equal(step(battle({ alliances: 'no' }), 1, 2), undefined);
  assert.equal(step(battle({ gameType: 'teams' }), 1, 2), 'ask');
  assert.equal(step(battle({ gameType: 'vsai' }), 3, 4), undefined);
  assert.equal(step(battle({ gameType: 'vsai' }), 1, 2), undefined);
});

test('the Priest and the Workshops are offered what the original offers them', () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const, theme: 'wind' as const };
  const world = createMatchWorld(defs, maps, missions, opts, { known: [], altarLevel: 1 });
  const ui = createUiState(ME);
  const offer = (id: number, kind: 'build' | 'produce') => {
    ui.selected = id;
    const { actions } = hudModel(world.view(), ME, ui, { atlases: [], frames: {} }).selected!;
    return actions.flatMap((action) => (action.kind === kind ? action.type : []));
  };
  const { tech } = world.players.get(ME)!;
  tech.clear();

  for (const id of ['suncannon', 'sunbattery', 'rainbattery', 'raincannon', 'thunderbattery']) {
    tech.add(id);
  }

  // A Temple stands, so none is offered; a Generator alone opens no Workshop of its Fury.
  const priest = world.priestOf(ME)!.id;
  assert.deepEqual(offer(priest, 'build'), ['rainfactory', 'sunfactory', 'altar']);
  const temple = world.templeOf(ME)!;
  const { x, y } = temple;
  world.apply({ t: 'salvage', player: ME, target: temple.id });
  assert.deepEqual(offer(priest, 'build').slice(0, 3), [
    'windvortex',
    'rainvortex',
    'thundervortex',
  ]);

  // The Sun Workshop lists the Generators of every Fury before its units; what another Workshop
  // makes is gone from its list.
  const sun = world.spawnBuilding('sunfactory', ME, x, y);
  const rain = world.spawnBuilding('rainfactory', ME, x + 10, y);
  assert.deepEqual(offer(rain.id, 'produce'), ['rainbattery', 'raincannon']);
  assert.deepEqual(offer(sun.id, 'produce').sort(), [
    'rainbattery',
    'sunbattery',
    'suncannon',
    'thunderbattery',
  ]);
  assert.equal(offer(sun.id, 'produce').at(-1), 'suncannon');
  rain.slots.push('rainbattery');
  assert.ok(!offer(sun.id, 'produce').includes('rainbattery'));
});

test('the Priest’s menu tells why the Workshop of his Fury cannot be built, and what it takes', () => {
  const locked = (world: World) => {
    const ui = createUiState(ME);
    ui.selected = world.priestOf(ME)!.id;
    const { actions } = hudModel(world.view(), ME, ui, { atlases: [], frames: {} }).selected!;
    return actions.flatMap((action) => (action.kind === 'locked' ? action : []));
  };
  const skirmish = (theme: 'wind' | 'rain', altarLevel: number, known: string[] = []) =>
    createMatchWorld(
      defs,
      maps,
      missions,
      { ...DEFAULT_OPTIONS, mode: 'skirmish', theme },
      { known, altarLevel },
    );
  // An Altar of level 1 grants a Generator alone of the Wind, but the Acid Barricade of the Rain.
  const [wind] = locked(skirmish('wind', 1, ['windbattery']));
  assert.equal(wind!.label, 'Збудувати: Майстерня Вітру');
  assert.match(wind!.why, /«Вітер».*з рівня 2: спершу/);
  assert.match(locked(skirmish('wind', 2))[0]!.why, /виберіть у дар юніт/);
  assert.match(locked(skirmish('rain', 1))[0]!.why, /«Дощ».*виберіть у дар юніт/);
  // With the Knowledge the Workshop itself is offered.
  assert.deepEqual(locked(skirmish('wind', 1, ['windarcher'])), []);

  // A mission grants nothing.
  const world = skirmish('wind', 1);
  world.multiplayer = false;
  assert.match(locked(world)[0]!.why, /У цій місії/);
});

test('the gift window of a Sacrifice offers the units of the Altar’s Level of all four Furies', () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const, theme: 'wind' as const };
  const world = createMatchWorld(defs, maps, missions, opts, { known: [], altarLevel: 1 });
  const temple = world.templeOf(ME)!;
  const altar = world.spawnBuilding('altar', ME, temple.x + 10, temple.y);
  const ui = createUiState(ME);
  const atlas = { atlases: [], frames: {} };
  assert.equal(hudModel(world.view(), ME, ui, atlas).gift, null);
  ui.gift = { altar: altar.id, until: world.tick + 150 };
  const gift = hudModel(world.view(), ME, ui, atlas).gift!;
  assert.equal(gift.furies.length, 4);
  // Level 1: the Arc Spire of Thunder is offered, the Sun Cannon known from the start is greyed.
  assert.ok(gift.furies[2]!.units.some((u) => u.id === 'thunderfence' && !u.known));
  assert.ok(gift.furies[3]!.units.some((u) => u.id === 'suncannon' && u.known));
  assert.equal(gift.chosen, 'storm');
  assert.equal(gift.seconds, 15);
  assert.deepEqual([gift.upgrade.gift, gift.upgrade.open], ['upgrade', true]);
  // He who knows all there is may advance to the next Rank instead.
  const me = world.players.get(ME)!;
  const known = [...me.tech];
  const all = [0, 1, 2].flatMap((upgrades) => giftsOf(world, { upgrades }));
  all.forEach((id) => me.tech.add(id));
  ui.rank = 3;
  const { upgrade } = hudModel(world.view(), ME, ui, atlas).gift!;
  assert.deepEqual([upgrade.gift, upgrade.open], ['rank', true]);
  assert.match(upgrade.label, /4/);
  ui.selected = altar.id;
  const offered = hudModel(world.view(), ME, ui, atlas).selected!.actions.flatMap((action) =>
    action.kind === 'gift' ? action.gift : [],
  );
  assert.deepEqual(offered, ['rank']);
  me.tech = new Set(known);
  // It closes by itself when its time is up.
  ui.gift.until = world.tick;
  assert.equal(hudModel(world.view(), ME, ui, atlas).gift, null);
});

test('hudModel exposes canChat and hasAllies for battle chat controls', () => {
  const ui = createUiState(ME);
  const atlas = { atlases: [], frames: {} };
  const seats = [1, 2, 6].map((id) => ({
    id,
    name: `P${id}`,
    theme: 'wind' as const,
    known: [],
    altarLevel: 1,
    rank: 0,
  }));
  const teamWorld = createNetWorld(
    defs,
    seats,
    settingsOf(normalizeOptions({ gameType: 'teams' }, [])),
  );
  const model = hudModel(teamWorld.view(), ME, ui, atlas, false, true);
  assert.equal(model.canChat, true);
  assert.equal(model.hasAllies, true);
  const soloWorld = createNetWorld(
    defs,
    seats,
    settingsOf(normalizeOptions({ gameType: 'free' }, [])),
  );
  const soloModel = hudModel(soloWorld.view(), ME, ui, atlas, false, false);
  assert.equal(soloModel.canChat, false);
  assert.equal(soloModel.hasAllies, false);
});

test('who only watches is told whose battle it is: the computer’s or people’s', () => {
  const ui = { ...createUiState(ME), watching: true };
  const atlas = { atlases: [], frames: {} };
  const view = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS).view();
  assert.match(hudModel(view, ME, ui, atlas).hint, /Комп’ютер грає за всі сторони/);
  assert.match(
    hudModel(view, ME, { ...ui, spectator: true }, atlas).hint,
    /^Ви спостерігаєте за боєм/,
  );
});
