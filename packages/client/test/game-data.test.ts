import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadDefs } from '@netstorm/sim';
import {
  encyclopediaOf,
  hotFeet,
  slimUnits,
  type Article,
  type Encyclopedia,
} from '../src/game/unit-data.js';
import { mapsOf, slimMissions, inOrderOf, translateMissions } from '../src/game/game-data.js';
import { reflow } from '../src/game/script-text.js';
import { knowledgeOf } from '../src/game/knowledge.js';
import { knowledgeTable } from '../src/input/hotkeys.js';
import { read, defs, maps, missions } from './data.js';

test('shipped data keeps the maps of the missions and the campaign briefings only', () => {
  assert.deepEqual(Object.keys(maps.thewarbegins!), ['islands', 'geysers', 'bridges', 'units']);
  // One map for each mission, its Easy and Hard files sharing the Normal one's.
  assert.deepEqual(
    Object.keys(mapsOf(missions, maps)).length,
    new Set(missions.map((m) => m.map)).size,
  );
  assert.deepEqual(maps.thewarbegins!.islands, [
    [17, 5, 6, 240],
    [3, 8, 7, 146],
  ]);
  assert.ok(maps.thewarbegins!.geysers.length > 0);
  const mission = missions.find((m) => m.id === 'thewarbegins')!;
  assert.equal(mission.title, 'The War Begins!');
  assert.equal(mission.enemy, 'The Jailer');
  assert.equal(mission.storm, 3000);
  assert.equal(mission.aiDelay, 6);
  // The title line is dropped and the original's hard line breaks are reflowed.
  assert.match(mission.briefing, /^"Darkness and tyranny/);
  assert.match(mission.briefing, /Lords of Darkness are now/);
  assert.match(mission.briefing, /\n--Lament of Light\n/);
  // "[Succeeded][BadTeamDead]" is one page by both names, and it completes the mission.
  assert.match(mission.pages.succeeded!.text, /Success/);
  assert.equal(mission.pages.badteamdead, mission.pages.succeeded);
  assert.ok(mission.pages.succeeded!.done);
  // The Easy and Hard files play on the Normal one's map; non-mission files are left out.
  assert.equal(missions.find((m) => m.id === 'thewarbeginseasy')?.map, 'thewarbegins');
  assert.ok(missions.every((m) => maps[m.map]));
});

test('verse keeps its lines, prose is joined, attributions stay apart', () => {
  const rescue = missions.find((m) => m.id === 'totherescue')!;
  assert.match(
    rescue.briefing,
    /^"For your friend and for devotion,\nCome up from the dusty ocean,\nand into the bleeding fray\."/,
  );
  assert.ok(!rescue.briefing.startsWith('To The Rescue')); // title differs in case only
  assert.equal(
    reflow('A wrapped \nline.  Two spaces.\n  --Captain X\n\nTheir souls\n--and yours'),
    'A wrapped line.  Two spaces.\n--Captain X\n\nTheir souls --and yours',
  );
});

test('reflow handles CRLF, blank lines with spaces and trailing spaces', () => {
  assert.equal(reflow('para one  \r\n \t\r\npara\r\ntwo \r\n'), 'para one\n\npara two');
  assert.equal(reflow('heir.  \n\nHis people'), 'heir.\n\nHis people');
  assert.equal(reflow(''), '');
});

test('Ukrainian verse and attributions keep their line breaks in mission briefings', () => {
  const translated = slimMissions(translateMissions(read('missions'), read('missions.uk')), maps);
  const rescue = translated.find((mission) => mission.id === 'totherescue')!;
  assert.match(rescue.briefing, /^«[^\n]+\n[^\n]+\n[^\n]+»\n— Книга Німбуса\n\n/);
  assert.equal(reflow('Слова\nавтора.\n— Книга Німбуса'), 'Слова автора.\n— Книга Німбуса');
});

test('Ukrainian mission pages keep the timers and show no script commands or English fallback', () => {
  const original = translateMissions(read('missions'), read('missions.en'));
  const translated = slimMissions(translateMissions(original, read('missions.uk')), maps);

  for (const mission of slimMissions(original, maps)) {
    const ours = translated.find(({ id }) => id === mission.id)!;
    assert.deepEqual(Object.keys(ours.pages), Object.keys(mission.pages), mission.id);

    for (const [key, page] of Object.entries(mission.pages)) {
      const other = ours.pages[key]!;
      const label = `${mission.id} / ${key}`;
      assert.deepEqual(other.timeout, page.timeout, label);
      assert.doesNotMatch(other.text, /\$\w+=/, label);

      if (page.text) {
        assert.match(other.text, /[а-яіїєґ]/iu, label);
      }
    }
  }
});

test('the encyclopedia tells of every unit there is to know, the same in both languages', () => {
  const articles = read('encyclopedia') as (Article & { types: string[] })[];
  const translation = read('encyclopedia.uk') as Encyclopedia;
  const english = encyclopediaOf(articles);
  const ukrainian = encyclopediaOf(articles, translation);
  assert.deepEqual(Object.keys(translation).sort(), articles.map(({ types }) => types[0]!).sort());

  // The same headings and paragraphs, of the same lines.
  const shape = ({ text }: Article): (number | 'head')[] =>
    text.map((part) => (typeof part === 'string' ? part.split('\n').length : 'head'));

  for (const [type, article] of Object.entries(english)) {
    const ours = ukrainian[type]!;
    assert.deepEqual(Object.keys(ours).sort(), Object.keys(article).sort(), type);
    assert.notDeepEqual(ours.text, article.text, type);
    assert.deepEqual(shape(ours), shape(article), type);
    assert.ok(!/<|&\w+;/.test(JSON.stringify(article)), `${type}: markup left in`);
  }

  // The pages about the game as a whole have titles, the articles of the units have quotations.
  const pages = Object.keys(english).filter((type) => english[type]!.title);
  assert.deepEqual(pages.slice(0, 3), ['furies', 'stormpower', 'energy']);
  assert.ok(pages.includes('sacrifice') && pages.every((type) => !defs.has(type)));
  assert.ok(Object.values(english).every(({ title, quote }) => title || quote !== undefined));

  // The Knowledge of every Fury, every spell, and what is there from the start.
  const known = knowledgeTable(new Set()).flatMap(({ units }) => units.map(({ id }) => id));
  const spells = [...defs.values()].filter((def) => /[^ ] Spell$/.test(def.cls));
  const others = ['sunwalker', 'windvortex', 'rainvortex', 'thundervortex', 'outpost', 'altar'];
  const shops = ['sunfactory', 'windfactory', 'rainfactory', 'thunderfactory'];
  const flyers = ['sunflyer', 'windflyer', 'rainflyer', 'priest', 'geyser'];
  const told = [...known, ...spells.map((def) => def.id), ...others, ...shops, ...flyers];
  assert.ok(known.length > 20 && spells.length > 15);
  assert.deepEqual(
    told.filter((type) => !english[type.toLowerCase()]),
    [],
  );
});

test('the units shipped to the browser are the units of the simulation, field for field', () => {
  const raw: unknown = JSON.parse(
    readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8'),
  );
  assert.deepEqual(loadDefs(slimUnits(raw)), loadDefs(raw));
});

test('the hot spot of a unit is read whichever way its .type file spells it', () => {
  const raw = [
    { id: 'rainBattery', hotFootRatioX: 0.5, hotFootRatioY: 0.4 },
    { id: 'windaviary', hotfootratiox: 0.5, hotfootratioy: 0.625 },
    { id: 'sunAviary', hotfootRatioX: 0, hotfootRatioY: 0.27 },
    { id: 'sunCannon', hotFootRatioY: 0.625 },
    { id: 'priest' },
  ];
  const feet = hotFeet(raw);
  assert.deepEqual(feet.get('rainbattery'), [0.5, 0.4]);
  assert.deepEqual(feet.get('windaviary'), [0.5, 0.625]);
  assert.deepEqual(feet.get('sunaviary'), [0, 0.27]);
  assert.deepEqual(feet.get('suncannon'), [0, 0.625]);
  assert.equal(feet.has('priest'), false);
  // What is shipped to the browser keeps them, under one spelling.
  assert.deepEqual(hotFeet(slimUnits(raw)), feet);
});

test('a translation replaces the texts and button labels of a mission and nothing else', () => {
  const translation = {
    thunderingpower: {
      title: 'Міць Грому',
      sections: { '@500': 'Записка від Маркіза.' },
      buttons: { Reply: 'Відповісти' },
    },
  };
  const ours = slimMissions(translateMissions(read('missions'), translation), maps);
  const power = ours.find((m) => m.id === 'thunderingpower')!;
  const original = missions.find((m) => m.id === 'thunderingpower')!;
  assert.equal(power.title, 'Міць Грому');
  const note = power.pages['@500']!;
  assert.equal(note.text, 'Записка від Маркіза.');
  assert.deepEqual(
    note.buttons.map((b) => [b.label, b.action, b.arg]),
    [
      ['Відповісти', 'Tell', 'Wife'],
      ['Ignore', 'DoNothing', '0'],
    ],
  );
  // What is not translated stays English; how the mission plays does not change.
  assert.equal(power.pages.wife!.text, original.pages.wife!.text);
  assert.deepEqual([power.timed, power.sides], [original.timed, original.sides]);
  assert.equal(ours.length, missions.length);
  // Listed as the original lists them, whatever the translated titles.
  assert.deepEqual(
    inOrderOf(missions, [...ours].reverse()).map((m) => m.id),
    missions.map((m) => m.id),
  );
});

test('a translation names the enemies of a mission', () => {
  const translation = { thewarbegins: { names: { aiName: 'Тюремник' } } };
  const ours = slimMissions(translateMissions(read('missions'), translation), maps);
  assert.equal(ours.find((m) => m.id === 'thewarbegins')!.enemy, 'Тюремник');
});

test('the Knowledge of a mission is what its header gives the player, lowest level first', () => {
  const first = missions.find((m) => m.id === 'thewarbegins')!;
  assert.deepEqual(
    knowledgeOf(defs, first, 'wind')
      .map((k) => k.def.id)
      .sort(),
    ['rainbattery', 'sunaviary', 'suncannon', 'sunwalker'],
  );
  assert.ok(
    knowledgeOf(defs, first, 'wind').every(
      (k, i, all) => i === 0 || all[i - 1]!.def.level <= k.def.level,
    ),
  );
  assert.equal(
    knowledgeOf(defs, first, 'wind').find((k) => k.def.id === 'sunwalker')!.kind,
    'Наземний транспорт',
  );
  // Without a mission the Fury's skirmish units are known.
  assert.ok(knowledgeOf(defs, undefined, 'thunder').some((k) => k.def.id === 'thundercannon'));
});
