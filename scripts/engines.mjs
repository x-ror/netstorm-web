/**
 * Whether a battle comes out alike in the browsers people play in: ten minutes of it, played in Node
 * (golden-replay.ts), are played back in the engines of Chrome, Firefox and Safari, and every hash of
 * the record has to agree. A battle between people parts where they do not: the language leaves the
 * last digits of an arctangent, for one, to the engine.
 *
 * `npm run test:engines`, once `npx playwright install firefox webkit` has fetched the browsers.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'vite';
import { chromium, firefox, webkit } from 'playwright';

const path = (name) => fileURLToPath(new URL(name, import.meta.url));
const BROWSERS = { chromium, firefox, webkit };
/** All three, or those named on the command line. */
const ENGINES = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(BROWSERS);

const [{ stdout }, [bundle]] = await Promise.all([
  promisify(execFile)(process.execPath, ['--import', 'tsx', path('golden-replay.ts')], {
    maxBuffer: 1 << 26, // 64 MiB of record
  }),
  build({
    configFile: false,
    logLevel: 'warn',
    build: {
      write: false,
      minify: false,
      lib: { entry: path('../packages/sim/src/index.ts'), name: 'sim', formats: ['iife'] },
    },
  }),
]);
const { code } = bundle.output[0];
const last = JSON.parse(stdout).frames.at(-1);

/** Play the record back in a browser. A hash that differs stops it, with the tick in the error. */
async function play(name) {
  const chrome = '/usr/bin/google-chrome';
  const executablePath = name === 'chromium' && existsSync(chrome) ? chrome : undefined;
  const browser = await BROWSERS[name].launch({ executablePath });

  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: code });
    const played = await page.evaluate((record) => {
      const world = window.sim.playReplay(JSON.parse(record));
      return { tick: world.tick, hash: world.hash() };
    }, stdout);
    assert.deepEqual(played, { tick: last.tick, hash: last.hash });
    return browser.version();
  } finally {
    await browser.close();
  }
}

const results = await Promise.allSettled(ENGINES.map(play));

for (const [i, result] of results.entries()) {
  const said = result.status === 'fulfilled' ? `${result.value} agrees` : result.reason;
  console.log(`${ENGINES[i]} ${said}`);
}

if (results.some(({ status }) => status === 'rejected')) {
  process.exit(1);
}

console.log(`${last.tick} ticks, hash ${last.hash}, in every engine`);
