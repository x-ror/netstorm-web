import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alliesOf, battleSides, SIDE_COUNTS, TEAM_MODES } from '../src/index.js';

const teamsOf = (count: number, mode: (typeof TEAM_MODES)[number]) => {
  const sides = battleSides(count, mode);
  return [0, 1].map((team) => sides.filter((side) => side.team === team).map(({ id }) => id));
};

test('the teams are those of the game types of the original', () => {
  assert.deepEqual(teamsOf(2, 'teams'), [[1], [2]]);
  // "Red+Purple vs Blue+Yellow": blue is 1, red 2, purple 5, yellow 6.
  assert.deepEqual(teamsOf(4, 'teams'), [
    [1, 6],
    [2, 5],
  ]);
  // "North vs South".
  assert.deepEqual(teamsOf(6, 'teams'), [
    [1, 6, 7],
    [2, 5, 8],
  ]);
});

test('every battle has as many sides as asked for, each of them once and the first among them', () => {
  for (const mode of TEAM_MODES) {
    for (const count of SIDE_COUNTS) {
      const sides = battleSides(count, mode);
      const ids = sides.map(({ id }) => id);
      assert.equal(new Set(ids).size, count, `${mode} ${count}`);
      assert.equal(ids[0], 1);
      assert.ok(ids.every((id) => id >= 1 && id <= 8));
      assert.equal(sides[0]!.team, 0);
      assert.ok(new Set(sides.map(({ team }) => team)).size > 1, 'somebody to fight');
    }
  }

  // Of an odd count the first side's team has one fewer.
  assert.deepEqual(teamsOf(5, 'teams'), [
    [1, 6],
    [2, 5, 8],
  ]);
  assert.deepEqual(alliesOf(battleSides(8, 'hunted'), 1), []);
  assert.deepEqual(alliesOf(battleSides(4, 'hunted'), 2), [5, 8]);
  assert.deepEqual(alliesOf(battleSides(6, 'teams'), 6), [1, 7]);
  assert.deepEqual(alliesOf(battleSides(8, 'free'), 3), []);
});
