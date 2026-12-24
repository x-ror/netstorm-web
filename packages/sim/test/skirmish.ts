/** A skirmish of two sides with all they know in their Workshops, and its cells. */
import { createSkirmish, createMission, type MissionMap, type World } from '../src/index.js';
import { equipWorkshops } from './workshops.js';
import { defs, read } from './data.js';

export const players = [
  { id: 1, name: 'Blue', theme: 'wind' as const, x: 40, y: 40 },
  { id: 2, name: 'Red', theme: 'rain' as const, x: 120, y: 40 },
];

export const mk = (seed = 1) => equipWorkshops(createSkirmish(defs, seed, players, [[80, 40]]));

export const bridge = (w: ReturnType<typeof mk>, from: number, to: number) => {
  for (let x = from; x <= to; x++) {
    w.terrain[40 * 256 + x] = 2;
    w.links[40 * 256 + x] = 0;
    w.owner[40 * 256 + x] = 1;
  }
};

/** A mission of the campaign as it starts. */
export function campaign(id: string): World {
  const maps = read('maps') as Record<string, MissionMap>;
  return createMission(defs, 1, maps[id]!, () => ({ name: '', theme: 'sun', storm: 0 }));
}
