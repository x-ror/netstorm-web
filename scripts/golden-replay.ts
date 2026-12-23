/**
 * The battle of golden-battle.ts, played here in Node and printed as a record. The browser test
 * plays the record back in the built client, so a rule that counts otherwise there fails with the
 * tick where it first did.
 */
import { readFileSync } from 'node:fs';
import { goldenBattle } from './golden-battle.js';

const units = JSON.parse(readFileSync(new URL('../data/units.json', import.meta.url), 'utf8'));
process.stdout.write(JSON.stringify(goldenBattle(units)));
