/** The shipped data, as the tests read it. */
import { readFileSync } from 'node:fs';
import { loadDefs } from '../src/index.js';

export const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../data/${name}.json`, import.meta.url), 'utf8'));

export const defs = loadDefs(read('units'));
