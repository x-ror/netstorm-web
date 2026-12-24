import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadDefs } from '@netstorm/sim';
import { slimMaps, slimMissions, translateMissions } from '../src/game/game-data.js';
import { grantedBy } from '../src/input/hotkeys.js';
import { knowledgeCard } from '../src/ui/knowledge-model.js';
import { DEFAULT_OPTIONS } from '../src/game/options.js';
import { createMatchWorld, ME } from '../src/game/setup.js';

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../data/${name}.json`, import.meta.url), 'utf8'));
const defs = loadDefs(read('units'));
const maps = slimMaps(read('maps'));
const original = translateMissions(read('missions'), read('missions.en'));
const english = slimMissions(original, maps);
const ukrainian = slimMissions(translateMissions(original, read('missions.uk')), maps);
const isPlayers = ({ id }: { id: string }) => id.startsWith('bc');
const mission = (id: string) => english.find((entry) => entry.id === id)!;

test('the nine missions of "Priest Training" are there, in both languages', () => {
  const [ours, translated] = [english.filter(isPlayers), ukrainian.filter(isPlayers)];
  assert.equal(ours.length, 9);
  assert.equal(translated.length, 9);
  const ids = new Set(english.map(({ id }) => id));

  for (const { id, title, sides, pages, briefing } of ours) {
    const other = translated.find((entry) => entry.id === id)!;
    assert.notEqual(other.title, title, id);
    assert.ok(briefing && other.briefing, id);

    for (const [name, page] of Object.entries(pages)) {
      const told = other.pages[name]!;
      // No marks of colour, no buttons and no captions of pictures are left in the text.
      assert.doesNotMatch(page.text, /~|\$|<|"\s{2,}"/, `${id} ${name}`);
      assert.equal(Boolean(told.text), Boolean(page.text), `${id} ${name}`);
      assert.doesNotMatch(told.text.replace('Q, W, S, A, Z та X', ''), /[A-NP-Za-z]/, id);
      assert.ok(
        told.buttons.every(({ label }) => /^[^A-Za-z]+$/.test(label)),
        `${id} ${name}`,
      );

      for (const { action, arg } of page.buttons) {
        // A button leads to a mission we have, or to a page of this one.
        assert.ok(action !== 'MissionBegin' || ids.has(arg.toLowerCase()), `${id} ${arg}`);
        assert.ok(
          action !== 'Tell' || arg === 'TryAgain' || pages[arg.toLowerCase()],
          `${id} ${arg}`,
        );
      }
    }

    for (const side of Object.keys(sides)) {
      const name = other.sides[Number(side)]?.name;
      assert.ok(!name || /^[^A-Za-z]+$/.test(name), `${id} ${name}`);
    }
  }
});

test('a line quoted from someone stays on the page, the captions of the pictures go', () => {
  const { text } = mission('bc5walkers76').pages['a.']!;
  assert.match(text, /"The ones you generally pick last may surprise you"/);
  assert.doesNotMatch(text, /"Golem"/);
  assert.doesNotMatch(mission('bc6mows76').pages['a.']!.text, /"Man o' War"/);
});

test('in "Menu" each Priest captured leads to his mission, by a page with only a button', () => {
  const { pages } = mission('bc1menu76');
  const leads = [2, 3, 4, 5, 6, 7].map((n) => {
    const { text, buttons } = pages[`ai${n}priestcaptured`]!;
    assert.equal(text, '');
    return buttons.map(({ action, arg }) => `${action} ${arg.toLowerCase()}`).join();
  });
  assert.deepEqual(leads, [
    'MissionBegin bc4bow_rush76',
    'MissionBegin bc2bridging76',
    'MissionBegin bc3acid_bar76',
    'MissionBegin bc5walkers76',
    'MissionBegin bc7sun_bars76',
    'MissionBegin bc6mows76',
  ]);
  // The secret one is behind the loss of the player's own Temple.
  assert.equal(pages.ai1templedead!.buttons[0]!.arg, 'bc9ssun_bars76');
});

test('no computer plays a side the mission switches off, and one denies salvage', () => {
  const plays = (id: string) => {
    const world = createMatchWorld(defs, maps, english, {
      ...DEFAULT_OPTIONS,
      mode: 'mission',
      mission: id,
    });
    return [...world.players.values()].map((player) => player.ai);
  };
  assert.deepEqual(plays('bc2bridging76'), [false, false]);
  assert.deepEqual(plays('bc4bow_rush76'), [false, true, true, true]);
  assert.deepEqual(
    english.filter((entry) => isPlayers(entry) && entry.noSalvage).map(({ id }) => id),
    ['bc5walkers76'],
  );
});

test('"Fury War" gives the Knowledge of a Fury with the page that tells so', () => {
  const war = mission('bc8fury76');
  assert.deepEqual(
    war.pages['@1']!.buttons.map(({ arg }) => war.pages[arg.toLowerCase()]!.grants),
    ['wind', 'rain', 'thunder', 'sun'],
  );
  assert.equal(war.pages.ai4priestdead!.grants, 'thunder');
  const given = grantedBy(war);
  assert.ok(given.includes('thundercannon') && given.includes('sunbattery'));
  assert.deepEqual(grantedBy(mission('bc4bow_rush76')), []);

  // The world has it from the start; what is not given yet is not shown as known.
  const world = createMatchWorld(defs, maps, english, {
    ...DEFAULT_OPTIONS,
    mode: 'mission',
    mission: war.id,
  });
  assert.ok(given.every((type) => world.players.get(ME)!.tech.has(type)));
  const known = (refused: ReadonlySet<string>) => {
    const card = knowledgeCard(world.view(), ME, refused);
    assert.ok(card.kind === 'knowledge');
    return card.rows.flatMap(({ units }) => units.filter((unit) => unit.known).map(({ id }) => id));
  };
  assert.ok(known(new Set()).includes('thundercannon'));
  assert.ok(!known(new Set(given)).includes('thundercannon'));
});
