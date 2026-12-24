import { readFileSync } from 'node:fs';
import { loadDefs } from '@netstorm/sim';
import { slimMaps, slimMissions } from '../src/game/game-data.js';
import { createMatchWorld } from '../src/game/setup.js';
import { DEFAULT_OPTIONS } from '../src/game/options.js';

export const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../data/${name}.json`, import.meta.url), 'utf8'));

export const defs = loadDefs(read('units'));

export const maps = slimMaps(read('maps'));

// A place with no map: the rectangular skirmish.
export const bare = {
  geysers: [
    [70, 150],
    [110, 120],
  ] as [number, number][],
  islands: [],
  bridges: [],
  units: [],
};

export const skirmish = () =>
  createMatchWorld(defs, { test: bare }, [], { ...DEFAULT_OPTIONS, mission: 'test' });

export const missions = slimMissions(read('missions'), maps);
