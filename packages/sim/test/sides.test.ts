import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alliesOf,
  battleSides,
  contenders,
  seatApart,
  SIDE_COUNTS,
  TEAM_MODES,
} from '../src/index.js';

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

test('against the computer the people are allies, each with a computer directly opposite', () => {
  const told = (people: number[]) =>
    contenders(people, 'vsai').map(({ id, team, computer }) => [id, team, computer]);
  assert.deepEqual(told([4, 1]), [
    [1, 0, false],
    [2, 1, true],
    [3, 1, true],
    [4, 0, false],
  ]);
  // Two who sit opposite each other have none.
  assert.deepEqual(told([1, 2]), [
    [1, 0, false],
    [2, 0, false],
  ]);
  // In the other game types there are people alone.
  assert.ok(contenders([1, 6, 8], 'teams').every(({ computer }) => !computer));
  assert.deepEqual(
    contenders([1, 6, 8], 'teams').map(({ team }) => team),
    [0, 0, 1],
  );
});

test('north against south each has a computer opposite too, but fights beside those of his half', () => {
  const told = (people: number[]) =>
    contenders(people, 'compass').map(({ id, team, computer }) => [id, team, computer]);
  // The south and the west: the computer of the one is an ally of the other's opponent.
  assert.deepEqual(told([1, 3]), [
    [1, 0, false],
    [2, 1, true],
    [3, 1, false],
    [4, 0, true],
  ]);
  assert.deepEqual(told([6, 5, 7]), [
    [5, 1, false],
    [6, 0, false],
    [7, 0, false],
    [8, 1, true],
  ]);
});

test('those who sit opposite each other are seated apart while there is room', () => {
  assert.equal(seatApart([1, 3], 3), null);
  assert.equal(seatApart([1, 2], 1), null, 'the first of the two stays');
  assert.equal(seatApart([1, 2], 2), 3);
  assert.equal(seatApart([1, 2, 4], 2), 5);
  assert.equal(seatApart([1, 2, 4, 5, 7], 2), null, 'nowhere to go');
});
