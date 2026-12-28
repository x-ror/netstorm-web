import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ERROR, parseReport } from '@netstorm/net';
import { errorText } from '../src/game/report.js';

test('an error is told without the addresses in it, and briefly', () => {
  const said = errorText(new TypeError('404 https://netstorm.example/data/units.json?room=ABCDEF'));
  assert.equal(said, 'TypeError: 404 …');
  assert.equal(errorText('x'.repeat(500)).length, MAX_ERROR);
  assert.equal(errorText(undefined), 'undefined');
  // What it makes of an error is a report the server takes.
  parseReport({ t: 'event', kind: 'error', message: errorText('a'.repeat(500)) });
});
