import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workerOf } from '../offline.js';

/** The list of files a worker starts with, and the name of its build. */
function listOf(worker: string): { files: Record<string, string>; build: string } {
  const [files, build] = worker.split('\n');
  return {
    files: JSON.parse(files!.slice('const FILES = '.length, -1)) as Record<string, string>,
    build: build!,
  };
}

test('the service worker lists a build without its music, and is another when a file changes', () => {
  const site: Record<string, string> = {
    'index.html': '<p>',
    'data/units.json': '[]',
    'music/ser22.mp3': 'la',
    'social/uk-wide.jpg': '',
    'robots.txt': '',
  };
  const built = () =>
    listOf(workerOf(Object.keys(site), (name) => Buffer.from(site[name]!), 'code();'));
  const first = built();
  assert.deepEqual(Object.keys(first.files), ['data/units.json', 'index.html']);
  assert.deepEqual(built(), first);
  site['music/ser22.mp3'] = 'la la';
  assert.deepEqual(built(), first);
  site['data/units.json'] = '[1]';
  const second = built();
  assert.notEqual(second.build, first.build);
  assert.notEqual(second.files['data/units.json'], first.files['data/units.json']);
  assert.equal(second.files['index.html'], first.files['index.html']);
});
