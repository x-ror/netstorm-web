import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  joined,
  parseAccountAnswer,
  parseAccountRequest,
  type AccountRequest,
  type Progress,
} from '../src/index.js';

const progress = (part: Partial<Progress> = {}): Progress => ({
  done: [],
  rank: 0,
  known: [],
  sacrifices: 0,
  altarLevel: 1,
  ...part,
});

test('what was won in two browsers is the player’s whole, in whichever order it comes', () => {
  const one = progress({ done: ['b', 'a'], known: ['suncannon'], altarLevel: 3 });
  const two = progress({ done: ['c', 'a'], known: ['golem', 'suncannon'] });
  const both = progress({
    done: ['a', 'b', 'c'],
    known: ['golem', 'suncannon'],
    altarLevel: 3,
  });
  assert.deepEqual(joined(one, two), both);
  assert.deepEqual(joined(two, one), both);
  assert.deepEqual(joined(both, one), both);
});

test('a higher Rank does not get back the Knowledge given up for it', () => {
  const before = progress({ done: ['a'], known: ['golem', 'suncannon'], altarLevel: 3 });
  const after = progress({ done: ['b'], rank: 1, known: ['suncannon'] });
  const both = progress({ done: ['a', 'b'], rank: 1, known: ['suncannon'], altarLevel: 3 });
  assert.deepEqual(joined(before, after), both);
  assert.deepEqual(joined(after, before), both);
});

test('the Level of an Altar that was given for a gift does not come back', () => {
  const raised = progress({ known: ['golem'], sacrifices: 4, altarLevel: 3 });
  const spent = progress({ known: ['golem', 'windaviary'], sacrifices: 5, altarLevel: 1 });
  assert.deepEqual(joined(raised, spent), spent);
  assert.deepEqual(joined(spent, raised), spent);
});

test('a request about an account is read whole, and nothing else is', () => {
  const requests: AccountRequest[] = [
    { t: 'new', progress: progress({ done: ['a'] }) },
    { t: 'sync', code: 'ABCD', progress: progress({ altarLevel: 3 }) },
    { t: 'forget', code: 'ABCD' },
  ];

  for (const request of requests) {
    assert.deepEqual(parseAccountRequest(JSON.parse(JSON.stringify(request))), request);
  }

  const wrong: unknown[] = [
    null,
    [],
    { t: 'open' },
    { t: 'new' },
    { t: 'forget' },
    { t: 'forget', code: 'A'.repeat(65) },
    { t: 'forget', code: 'ABCD', all: true },
    { t: 'new', progress: progress({ altarLevel: 4 }) },
    { t: 'new', progress: progress({ rank: -1 }) },
    { t: 'new', progress: progress({ sacrifices: 0.5 }) },
    { t: 'new', progress: progress({ known: ['x'.repeat(33)] }) },
    { t: 'new', progress: progress({ known: Array(65).fill('x') }) },
    { t: 'new', progress: progress({ done: Array(257).fill('x') }) },
    { t: 'new', progress: { ...progress(), storm: 5000 } },
  ];

  for (const request of wrong) {
    assert.throws(() => parseAccountRequest(request), TypeError, JSON.stringify(request));
  }
});

test('an answer that is not the server’s is not taken for one', () => {
  const answer = { t: 'made', code: 'ABCD', progress: progress() };
  assert.deepEqual(parseAccountAnswer(answer), answer);
  assert.deepEqual(parseAccountAnswer({ t: 'refused', why: 'unknown' }), {
    t: 'refused',
    why: 'unknown',
  });
  assert.throws(() => parseAccountAnswer('protocol 4, build none'), TypeError);
  assert.throws(() => parseAccountAnswer({ t: 'synced' }), TypeError);
});
