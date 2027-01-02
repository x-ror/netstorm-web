import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const url = 'http://127.0.0.1:4173/';
const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'preview',
    'packages/client',
    '--host',
    '127.0.0.1',
    '--port',
    '4173',
    '--strictPort',
  ],
  {
    cwd: new URL('../', import.meta.url),
    env: process.env,
    stdio: 'pipe',
  },
);
// The server of battles between people, for the two who meet near the end.
const NET_PORT = '4175';
const battles = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/main.ts'], {
  cwd: new URL('../', import.meta.url),
  env: { ...process.env, PORT: NET_PORT, HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const serving = once(battles.stdout, 'data');
/** Milliseconds a step of the battle over the network may take. */
const PATIENCE = 90_000;
// Ten minutes of battle, played in Node beside the rest of the test.
const golden = promisify(execFile)(
  process.execPath,
  ['--import', 'tsx', fileURLToPath(new URL('golden-replay.ts', import.meta.url))],
  { maxBuffer: 1 << 26 }, // 64 MiB of record
).then(({ stdout }) => JSON.parse(stdout));
// Awaited at the end; a failure before that is not to go unhandled.
golden.catch(() => {});
let browser;
let serverOutput = '';
server.stdout.on('data', (data) => {
  serverOutput += data;
});
server.stderr.on('data', (data) => {
  serverOutput += data;
});

try {
  let ready = false;

  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) {
      throw new Error(`Preview exited: ${serverOutput}`);
    }

    try {
      ready = (await fetch(url)).ok;
    } catch {}

    if (ready) {
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  assert.ok(ready, `Preview did not start: ${serverOutput}`);
  const executablePath =
    process.env.CHROMIUM_PATH
    ?? (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
  browser = await chromium.launch({
    executablePath,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'uk-UA' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  // A player who has done the campaign: every mission is open to play.
  const missions = JSON.parse(
    readFileSync(new URL('../data/missions.json', import.meta.url), 'utf8'),
  );
  await page.addInitScript(
    (done) => localStorage.setItem('netstorm.campaign', done),
    JSON.stringify(missions.map(({ file }) => file)),
  );
  await page.goto(url, { waitUntil: 'networkidle' });
  // The cursors over the map are named in the code alone, and a browser without a mouse asks for
  // none of them: the build has to have every one.
  const orders = readFileSync(new URL('../packages/client/src/input/orders.ts', import.meta.url));
  const cursors = [...String(orders).matchAll(/url\((cursors\/\w+\.png)\)/g)].map(
    ([, file]) => file,
  );
  assert.ok(cursors.length > 0, 'no cursors named in orders.ts');

  for (const file of cursors) {
    // Asked for what it has not, the preview answers with the page itself.
    const type = (await fetch(url + file)).headers.get('content-type');
    assert.equal(type, 'image/png', `${file} is not in the build`);
  }

  // Every page of the menu opens: the campaign's with its missions, the skirmish's with the ranks.
  await page.getByRole('button', { name: /Місії/ }).click();
  await page.locator('input[name=mission]').first().waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Назад' }).click();
  // The title screen opens on its categories; a skirmish starts from its own page.
  await page.getByRole('button', { name: /Сутичка/ }).click();
  await page.getByRole('button', { name: 'Почати' }).click();
  await page.waitForFunction(() => window.ns?.world.players.get(1).hand.length > 0);
  const result = await page.evaluate(() => {
    const { world, match, ground, entityLayer } = window.ns;
    // The pictures of the ground lie in containers, one for each row of the map.
    window.picturesIn = (layer) =>
      layer.children.reduce((sum, child) => sum + 1 + window.picturesIn(child), 0);
    const before = window.picturesIn(ground);
    // The island is grown by the builder, so a place for the first piece is looked for.
    const temple = world.templeOf(1);
    let drop = null;

    for (let y = temple.y - 40; y < temple.y + 40 && !drop; y++) {
      for (let x = temple.x - 40; x < temple.x + 40 && !drop; x++) {
        for (let rot = 0; rot < 4 && !drop; rot++) {
          const command = { t: 'dropPiece', player: 1, hand: 0, x, y, rot };
          drop = world.canDropPiece(command) === null ? command : null;
        }
      }
    }

    match.step([{ t: 'dropPiece', player: 1, hand: 0, x: 10, y: 10, rot: 0 }, drop]);
    const events = match.drainEvents();
    const rejected = events.find((event) => event.what === 'rejected')?.data.err;
    const accepted = events.some((event) => event.what === 'bridge');
    return { rejected, accepted, before, sprites: entityLayer.children.length, tick: world.tick };
  });
  assert.equal(result.rejected, 'not connected');
  assert.equal(result.accepted, true);
  assert.ok(result.sprites > 0);
  await page.waitForFunction(
    (before) => window.picturesIn(window.ns.ground) > before,
    result.before,
  );

  // The bridge: a right click turns the piece in hand, a left click lays it and empties the hand. The
  // piece taken with the next key at once, before the order is carried out, stays the one in hand.
  await page.waitForFunction(() => window.ns.world.players.get(1).hand.filter(Boolean).length > 3);
  const site = await page.evaluate(() => {
    const { world, camera } = window.ns;
    const temple = world.templeOf(1);

    for (let i = 0; i < 80 * 80; i++) {
      const x = temple.x - 40 + (i % 80);
      const y = temple.y - 40 + Math.floor(i / 80);

      for (let rot = 0; rot < 4; rot++) {
        if (world.canDropPiece({ player: 1, hand: 0, x, y, rot }) === null) {
          camera.position.set(
            640 - (x + 0.5) * 16 * camera.scale.x,
            400 - (y + 0.5) * 11 * camera.scale.y,
          );
          return { rot, third: world.players.get(1).hand[2].piece };
        }
      }
    }
  });
  await page.mouse.move(640, 400);
  await page.keyboard.press('1');

  for (let turned = 1; turned <= 4 + site.rot; turned++) {
    await page.mouse.click(640, 400, { button: 'right' });
    const { rot, kind } = await page.evaluate(() => ({
      rot: window.ns.ui.rot,
      kind: window.ns.ui.tool.kind,
    }));
    assert.deepEqual({ rot, kind }, { rot: turned % 4, kind: 'piece' });
  }

  const taken = await page.evaluate(() => {
    const { ui, world, app } = window.ns;
    const at = { clientX: 640, clientY: 400, pointerId: 1, pointerType: 'mouse', bubbles: true };
    const [first] = world.players.get(1).hand;
    app.canvas.dispatchEvent(new PointerEvent('pointerdown', at));
    app.canvas.dispatchEvent(new PointerEvent('pointerup', at));
    const after = ui.tool.kind;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    window.laid = () => world.players.get(1).hand[0] !== first;
    return { after, before: !window.laid() };
  });
  assert.deepEqual(taken, { after: 'select', before: true });
  await page.waitForFunction(() => window.laid());
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done())));
  assert.deepEqual(
    await page.evaluate(() => {
      const { ui, world } = window.ns;
      return [ui.tool, world.players.get(1).hand[2].piece];
    }),
    [{ kind: 'piece', hand: 2 }, site.third],
  );
  await page.keyboard.press('Escape');

  // Production Window: picking a unit arms the build tool, Escape returns to selection. Without a
  // Workshop it holds only what the Temple makes, the Golem.
  const golem = page.getByRole('button', { name: 'Голем', exact: true });
  await golem.click();
  assert.match(await golem.getAttribute('class'), /\bon\b/);
  await page.keyboard.press('f');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.ns.ui.tool.kind), 'select');

  // Selecting a carrier and clicking a geyser orders it to collect; the geyser is not bridged
  // yet, so the order comes back refused in the log.
  const screenOf = (x, y) =>
    page.evaluate(
      ([cx, cy]) => {
        const { camera } = window.ns;
        return {
          x: camera.x + (cx + 0.5) * 16 * camera.scale.x,
          y: camera.y + (cy + 0.5) * 11 * camera.scale.y,
        };
      },
      [x, y],
    );
  // The first mission gives the player no transport; the Priest fetches crystals as one does.
  const transport = await page.evaluate(() => {
    const { world, camera } = window.ns;
    const t = world.priestOf(1);
    camera.position.set(
      640 - (t.x + 0.5) * 16 * camera.scale.x,
      400 - (t.y + 0.5) * 11 * camera.scale.y,
    );
    return { id: t.id, x: t.x, y: t.y };
  });
  let point = await screenOf(transport.x, transport.y);
  await page.mouse.click(point.x, point.y);
  assert.equal(await page.evaluate(() => window.ns.ui.selected), transport.id);
  // His menu tells why the Workshop of a Fury he has no Knowledge of cannot be built.
  await page.mouse.click(point.x, point.y, { button: 'right' });
  const locked = page.locator('.context').getByRole('menuitem', { name: /Майстерня Вітру/ });
  assert.ok(await locked.isDisabled());
  await locked.getByText('Потрібне Знання стихії «Вітер»').waitFor();

  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.ns.ui.selected), transport.id);
  const geyser = await page.evaluate(() => {
    const { world, camera } = window.ns;
    const priest = world.priestOf(1);
    // A geyser out in the open sky, not one that happens to sit on the island, and out of reach:
    // the map is a new one each time, and on some the first piece already leads to a geyser.
    const open = (e) =>
      [
        [-2, 0],
        [2, 0],
        [0, -2],
        [0, 2],
      ].every(([dx, dy]) => world.terrain[(e.y + dy) * 256 + e.x + dx] === 0);
    const reached = (e) =>
      world.wayOf(priest, ([x, y]) => Math.abs(x - e.x) + Math.abs(y - e.y) === 1) !== null;
    const g = [...world.entities.values()].find(
      (e) => e.kind === 'geyser' && open(e) && !reached(e),
    );
    camera.position.set(
      640 - (g.x + 0.5) * 16 * camera.scale.x,
      400 - (g.y + 0.5) * 11 * camera.scale.y,
    );
    return { x: g.x, y: g.y };
  });
  point = await screenOf(geyser.x, geyser.y);
  await page.mouse.click(point.x, point.y);
  await page.locator('.log').getByText('Збір: туди не дійти').waitFor();

  // Pause stops the simulation; Space resumes it.
  await page.keyboard.press(' ');
  const pausedAt = await page.evaluate(() => window.ns.world.tick);
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.ns.world.tick), pausedAt);
  await page.keyboard.press(' ');

  // The minimap moves the camera.
  const cameraBefore = await page.evaluate(() => window.ns.camera.x);
  const minimap = await page.locator('.minimap').boundingBox();
  await page.mouse.click(minimap.x + minimap.width * 0.8, minimap.y + minimap.height * 0.5);
  assert.notEqual(await page.evaluate(() => window.ns.camera.x), cameraBefore);

  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 100);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(700, 450, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await page.waitForFunction((tick) => window.ns.world.tick > tick, result.tick);
  const replay = await page.evaluate(() => {
    const { world, match, playReplay } = window.ns;
    const restored = playReplay(JSON.parse(JSON.stringify(match.export())));
    return { actual: world.hash(), replayed: restored.hash(), tick: restored.tick };
  });
  assert.equal(replay.actual, replay.replayed);
  assert.ok(replay.tick > result.tick);
  // Kept for the end of the test, when this match is closed.
  const playReplay = await page.evaluateHandle(() => window.ns.playReplay);

  // Synthetic key schedules are independent of OS repeats and display refresh rate.
  const cameraTiming = await page.evaluate(() => {
    const { app, camera, advanceCamera } = window.ns;
    app.stop();
    const distances = [];

    for (const fps of [30, 60, 144]) {
      camera.position.set(0, 0);
      advanceCamera(0);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));

      for (let frame = 0; frame < fps; frame++) {
        advanceCamera(1000 / fps);
      }

      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft' }));
      distances.push(Math.round(camera.x)); // it stands an eighth of a pixel off
    }

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    window.dispatchEvent(new Event('blur'));
    const before = camera.x;
    advanceCamera(100);
    app.start();
    return { distances, stoppedOnBlur: camera.x === before };
  });
  assert.deepEqual(cameraTiming.distances, [480, 480, 480]);
  assert.equal(cameraTiming.stoppedOnBlur, true);

  const hiddenTick = await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    return window.ns.world.tick;
  });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.ns.world.tick), hiddenTick);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction((tick) => window.ns.world.tick > tick, hiddenTick);

  // On a phone held upright the whole bar fits, the menu button at its end too.
  const wide = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  const { x, width } = await page.getByRole('button', { name: 'Меню' }).boundingBox();
  assert.ok(x + width <= 390, `the menu button ends at ${x + width}`);
  await page.setViewportSize(wide);

  // Leaving the match returns to the menu and releases the scene. The button asks first.
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('button', { name: 'Воювати далі' }).click();
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('button', { name: 'До меню' }).click();
  await page.getByRole('button', { name: /Сутичка/ }).waitFor();
  assert.equal(await page.evaluate(() => window.ns), undefined);

  // The objectives of a mission, read in battle; the Knowledge opened from there leads back to
  // them, the battle waiting.
  await page.getByRole('button', { name: /Місії/ }).click();
  await page.locator('input[name=mission][value="breakingthrough"]').check({ force: true });
  await page.getByRole('button', { name: 'Почати' }).click();
  await page.waitForFunction(() => window.ns?.world.tick > 0);
  await page.keyboard.press('F8');
  const briefing = page.locator('.overlay');
  await briefing.getByRole('button', { name: 'Далі' }).click();
  await briefing.getByRole('button', { name: 'База знань' }).click();
  // A unit there opens its article, though none stands in the battle; Escape leads back a step.
  await briefing.getByRole('button', { name: 'Крижана вежа' }).click();
  await briefing.getByText('спершу вмов кригу танути навспак').waitFor();
  await page.keyboard.press('Escape');
  await briefing.getByRole('button', { name: 'Крижана вежа' }).waitFor();
  // So does a page about the game, with its headings.
  await briefing.getByRole('button', { name: 'Тактика' }).click();
  await briefing.getByRole('heading', { name: 'Стрільці' }).waitFor();
  await page.keyboard.press('Escape');
  const readAt = await page.evaluate(() => window.ns.world.tick);
  await page.keyboard.press('Escape');
  await briefing.getByRole('button', { name: 'Грати' }).waitFor();
  assert.equal(await page.evaluate(() => window.ns.world.tick), readAt);
  await briefing.getByRole('button', { name: 'Грати' }).click();
  await page.waitForFunction((tick) => window.ns.world.tick > tick, readAt);

  // A right click on a unit opens its menu, where the encyclopedia tells about it; the commands
  // under the article stay in the window.
  const temple = await page.evaluate(() => {
    const { world, camera } = window.ns;
    const { x, y, fx, fy } = world.templeOf(1);
    camera.position.set(
      640 - (x + fx / 2) * 16 * camera.scale.x,
      300 - (y + fy / 2) * 11 * camera.scale.y,
    );
    return { x: 640, y: 290 };
  });
  await page.mouse.click(temple.x, temple.y, { button: 'right' });
  await page.locator('.context').getByRole('menuitem', { name: 'Про юніта' }).click();
  await page.locator('.context blockquote').getByText('Кров святих мужів').waitFor();
  const menu = await page.locator('.context').boundingBox();
  assert.ok(menu.y >= 0 && menu.y + menu.height <= 800, 'the menu of a unit stays in the window');
  assert.deepEqual(errors, []);

  // The main page speaks English to a browser that does not ask for Ukrainian.
  const foreigner = await browser.newPage({ locale: 'de-DE' });
  await foreigner.goto(url, { waitUntil: 'networkidle' });
  await foreigner.getByRole('button', { name: /Skirmish/ }).waitFor();
  await foreigner.close();

  // The page for those who read English opens in it, and finds the files of the folder above.
  const english = await browser.newPage();
  english.on('pageerror', (error) => errors.push(error.message));
  english.on('response', (response) => {
    if (response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  await english.goto(`${url}en/`, { waitUntil: 'networkidle' });
  await english.getByRole('button', { name: /Skirmish/ }).click();
  await english.getByRole('button', { name: 'Start' }).click();
  await english.waitForFunction(() => window.ns?.world.tick > 0);
  // The button of the top bar finds the Priest.
  await english.getByRole('button', { name: 'Find your Priest' }).click();
  await english.waitForFunction(() => {
    const { world, ui } = window.ns;
    return ui.selected === world.priestOf(1).id;
  });
  // A slider of the sound is remembered, and M turns the sound off.
  await english.getByRole('button', { name: 'Sound', exact: true }).click();
  await english.getByRole('slider', { name: 'Music' }).fill('40');
  await english.getByRole('dialog').getByRole('button', { name: 'Continue' }).click();
  await english.keyboard.press('m');
  assert.deepEqual(
    await english.evaluate(() => [
      JSON.parse(localStorage.getItem('netstorm.volumes')).music,
      window.ns.ui.muted,
    ]),
    [0.4, true],
  );
  // The drawing outlives the Upgrades of a Workshop. The picture of one is made for it and goes when
  // it is over, while the picture over the Workshop, its falling water, stays.
  await english.evaluate(() => {
    const { world } = window.ns;
    const { x, y } = world.priestOf(1);
    const workshop = world.spawnBuilding('rainfactory', 1, x - 1, y - 1);
    workshop.rising = 0;
    window.workshop = workshop.id;
  });

  for (let upgrade = 0; upgrade < 12; upgrade++) {
    await english.evaluate(
      (ticks) => {
        const workshop = window.ns.world.entities.get(window.workshop);
        workshop.upgrades = 0;
        workshop.upgrading = ticks;
      },
      3 + (upgrade % 4),
    );
    await english.waitForFunction(
      () => window.ns.world.entities.get(window.workshop).upgrading === 0,
    );
  }

  const upgradedAt = await english.evaluate(() => window.ns.world.tick);
  await english.waitForFunction((tick) => window.ns.world.tick > tick + 2, upgradedAt);
  await english.close();
  assert.deepEqual(errors, []);

  // A tablet: a finger tries a place, turns the piece, lays it and puts the next one away.
  const tablet = await browser.newPage({
    locale: 'uk-UA',
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
    isMobile: true,
  });
  tablet.on('pageerror', (error) => errors.push(error.message));
  await tablet.goto(url, { waitUntil: 'networkidle' });
  await tablet.getByRole('button', { name: /Сутичка/ }).tap();
  await tablet.getByRole('button', { name: 'Почати' }).tap();
  await tablet.waitForFunction(() => window.ns?.world.players.get(1).hand.length > 0);
  const place = await tablet.evaluate(() => {
    const { world, camera } = window.ns;
    const temple = world.templeOf(1);

    for (let i = 0; i < 80 * 80; i++) {
      const x = temple.x - 40 + (i % 80);
      const y = temple.y - 40 + Math.floor(i / 80);

      for (let rot = 0; rot < 4; rot++) {
        if (world.canDropPiece({ player: 1, hand: 0, x, y, rot }) === null) {
          camera.position.set(
            600 - (x + 0.5) * 16 * camera.scale.x,
            380 - (y + 0.5) * 11 * camera.scale.y,
          );
          return { x, y, rot };
        }
      }
    }
  });
  const held = () => tablet.evaluate(() => ({ ...window.ns.ui.hover, rot: window.ns.ui.rot }));
  const bridges = () =>
    tablet.evaluate(
      () => window.ns.world.terrain.filter((cell) => cell === 2 || cell === 3).length,
    );
  await tablet.locator('.hand button').first().tap();
  await tablet.touchscreen.tap(600, 380);
  assert.deepEqual(await held(), { x: place.x, y: place.y, rot: 0 });
  assert.equal(await bridges(), 0, 'the first touch only tries the place');

  for (let i = 0; i < place.rot; i++) {
    await tablet.getByRole('button', { name: 'Повернути' }).tap();
  }

  assert.deepEqual(await held(), place);
  await tablet.touchscreen.tap(600, 380);
  await tablet.waitForFunction(() =>
    window.ns.world.terrain.some((cell) => cell === 2 || cell === 3),
  );
  // Laid, it leaves the hand empty; the next one is put away. That is the one in the second slot: the
  // panel may still show the piece just laid in the first.
  await tablet.locator('.fingers').waitFor({ state: 'detached' });
  await tablet.locator('.hand button[title$="(2)"]').tap();
  await tablet.getByRole('button', { name: 'Скасувати' }).tap();
  await tablet.waitForFunction(() => window.ns.ui.tool.kind === 'select');
  await tablet.locator('.fingers').waitFor({ state: 'detached' });
  await tablet.close();
  assert.deepEqual(errors, []);

  // A phone: one card of the panel at a time, the map free while a piece is placed, and the fingers.
  const phone = await browser.newPage({
    locale: 'uk-UA',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  phone.on('pageerror', (error) => errors.push(error.message));
  await phone.goto(url, { waitUntil: 'networkidle' });
  await phone.getByRole('button', { name: /Сутичка/ }).tap();
  await phone.getByRole('button', { name: 'Почати' }).tap();
  await phone.waitForFunction(
    () => window.ns?.world.players.get(1).hand.filter(Boolean).length > 0,
  );
  const tabOf = (name) => phone.locator('.panel__tab', { hasText: name });
  await tabOf('Мости').tap();
  await phone.locator('.hand').waitFor({ state: 'hidden' });
  await tabOf('Мости').tap();
  await phone.locator('.hand button').first().tap();
  await phone.locator('.panel').waitFor({ state: 'hidden' });

  for (const name of ['Повернути', 'Поставити', 'Скасувати']) {
    const button = phone.getByRole('button', { name });
    const box = await button.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844, name);
    assert.ok(await button.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name} is cut`);
  }

  await phone.getByRole('button', { name: 'Скасувати' }).tap();
  await phone.locator('.hand').waitFor();
  // The Priest, low on the screen: his menu opens under the finger that rests on him, and the finger
  // coming up chooses nothing from it.
  await phone.evaluate(() => {
    const { world, camera } = window.ns;
    const { x, y } = world.priestOf(1);
    camera.position.set(
      195 - (x + 0.5) * 16 * camera.scale.x,
      480 - (y + 0.5) * 11 * camera.scale.y,
    );
  });
  const fingers = await phone.context().newCDPSession(phone);
  const touch = (type, ...touchPoints) =>
    fingers.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', { x: 195, y: 480 });
  await phone.locator('.context').waitFor();
  await touch('touchEnd');
  await phone.waitForTimeout(200);
  assert.ok(await phone.locator('.context').isVisible());
  assert.equal(await phone.evaluate(() => window.ns.ui.tool.kind), 'select');
  await phone
    .locator('.context')
    .getByRole('menuitem', { name: /Збудувати: Вівтар/ })
    .tap();
  assert.equal(await phone.evaluate(() => window.ns.ui.tool.kind), 'build');
  await phone.getByRole('button', { name: 'Скасувати' }).tap();
  // He is still selected, and the panel tells of him.
  await phone.locator('.info__name').waitFor();
  assert.ok(await phone.locator('.hand').isHidden());
  // Two fingers carry the map, and the one left goes on with it.
  const standing = () =>
    phone.evaluate(() => [window.ns.camera.x, window.ns.camera.y].map(Math.round));
  const [fromX, fromY] = await standing();
  await touch('touchStart', { x: 150, y: 300, id: 1 }, { x: 250, y: 300, id: 2 });
  await touch('touchMove', { x: 180, y: 340, id: 1 }, { x: 280, y: 340, id: 2 });
  assert.deepEqual(await standing(), [fromX + 30, fromY + 40]);
  await touch('touchEnd', { x: 280, y: 340, id: 2 }); // the one lifted
  await touch('touchMove', { x: 190, y: 360, id: 1 });
  await touch('touchEnd');
  assert.deepEqual(await standing(), [fromX + 40, fromY + 60]);
  // Turned on its side, it looks at the same place, and the panel stands beside the map.
  await phone.setViewportSize({ width: 844, height: 390 });
  // The window has its new size a little before it tells of it.
  await phone.waitForFunction(
    ([x, y]) => Math.round(window.ns.camera.x) === x && Math.round(window.ns.camera.y) === y,
    [fromX + 40 + 227, fromY + 60 - 227],
  );
  assert.ok((await phone.locator('.panel').boundingBox()).width < 300);
  await phone.close();
  assert.deepEqual(errors, []);

  // Actual emulated DPRs and each discrete physical-pixel zoom level, with reduced motion.
  for (const deviceScaleFactor of [1, 1.5, 2]) {
    const pixelPage = await browser.newPage({
      locale: 'uk-UA',
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor,
      reducedMotion: 'reduce',
    });
    await pixelPage.goto(url, { waitUntil: 'networkidle' });
    await pixelPage.getByRole('button', { name: /Сутичка/ }).click();
    await pixelPage.getByRole('button', { name: 'Почати' }).click();
    await pixelPage.waitForFunction(() => !!window.ns);
    const pixels = await pixelPage.evaluate(() => {
      const { camera, cameraTools, app } = window.ns;
      app.stop();
      const samples = [];
      camera.scale.set(0.5 / devicePixelRatio);
      samples.push({ scale: camera.scale.x * devicePixelRatio, snapped: true, error: 0 });

      for (let level = 0; level < 5; level++) {
        const before = cameraTools.cellAt(camera, 640, 400);
        cameraTools.zoomAt(camera, 640, 400, 1.1);
        const after = cameraTools.cellAt(camera, 640, 400);
        samples.push({
          scale: camera.scale.x * devicePixelRatio,
          // An eighth of a pixel off a whole one, always the same: see OFF_PIXEL in camera.ts.
          snapped: [camera.x, camera.y].every((at) => {
            const past = at * devicePixelRatio - Math.floor(at * devicePixelRatio);
            return Math.abs(past - 0.125) < 1e-8;
          }),
          error: Math.hypot(before.x - after.x, before.y - after.y),
        });
      }

      camera.scale.set(1 / devicePixelRatio);
      const touch = (type, id, x) =>
        app.canvas.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            clientX: x,
            clientY: 400,
            bubbles: true,
          }),
        );
      touch('pointerdown', 101, 640);
      touch('pointerdown', 102, 740);
      touch('pointermove', 102, 820);
      touch('pointerup', 101, 640);
      touch('pointerup', 102, 820);
      return { samples, pinchScale: camera.scale.x * devicePixelRatio };
    });
    assert.deepEqual(
      pixels.samples.map((sample) => sample.scale),
      [0.5, 1, 2, 3, 4, 4],
    );
    assert.ok(pixels.samples.every((sample) => sample.snapped && sample.error <= 1));
    assert.equal(pixels.pinchScale, 2);
    await pixelPage.close();
  }

  // The ten minutes of battle come out alike in Node, which played them, and in the browser.
  const record = await golden;
  assert.ok(record.frames.length > 0);
  const played = await playReplay.evaluate((play, battle) => {
    const world = play(battle);
    return { hash: world.hash(), tick: world.tick };
  }, record);
  assert.deepEqual(played, { hash: record.frames.at(-1).hash, tick: record.frames.at(-1).tick });

  // The introduction plays over the title screen, or says why not where a browser has no codec for
  // it, and Escape leaves it.
  const viewer = await browser.newPage({ locale: 'uk-UA' });
  viewer.on('pageerror', (error) => errors.push(error.message));
  await viewer.goto(url, { waitUntil: 'networkidle' });
  await viewer.getByRole('button', { name: /Вступ/ }).click();
  await viewer.waitForFunction(() => {
    const video = document.querySelector('.intro video');
    return video
      ? video.currentTime > 0 && video.textTracks.length === 2
      : !!document.querySelector('.intro p');
  });
  await viewer.keyboard.press('Escape');
  await viewer.locator('.intro').waitFor({ state: 'detached' });
  await viewer.close();
  assert.deepEqual(errors, []);

  // What was won in one browser is found in another by the code of the player's account.
  await serving;
  const online = `${url}?server=ws://127.0.0.1:${NET_PORT}/net`;
  // The rules are agreed to once, before the first thing that is kept on the server.
  const agree = async (page, check = /погоджуюся/, go = 'Продовжити') => {
    await page.getByRole('checkbox', { name: check }).check();
    await page.getByRole('button', { name: go }).click();
  };
  const accountOf = async (prepare) => {
    const page = await (await browser.newContext({ locale: 'uk-UA' })).newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(prepare);
    await page.goto(online, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Акаунт/ }).click();
    await agree(page);
    return page;
  };
  const winner = await accountOf(() => {
    localStorage.setItem('netstorm.campaign', '["thewarbegins"]');
    localStorage.setItem('netstorm.profile', '{"rank":1,"known":["windaviary"],"altarLevel":2}');
  });
  await winner.getByRole('button', { name: 'Створити акаунт' }).click();
  await winner.getByText('Прогрес збережено на сервері').waitFor();
  const code = await winner.getByLabel('Особистий код').inputValue();
  assert.match(code, /^(\w{4}-){3}\w{4}$/);
  const elsewhere = await accountOf(() => undefined);
  await elsewhere.getByLabel('Особистий код').fill(code.toLowerCase());
  await elsewhere.getByRole('button', { name: 'Увійти' }).click();
  await elsewhere.getByText('Прогрес збережено на сервері').waitFor();
  assert.deepEqual(
    await elsewhere.evaluate(() =>
      ['netstorm.campaign', 'netstorm.profile'].map((key) => JSON.parse(localStorage.getItem(key))),
    ),
    [['thewarbegins'], { rank: 1, known: ['windaviary'], altarLevel: 2, sacrifices: 0 }],
  );
  await elsewhere.getByText('Ранг 2, рівень 5').waitFor();
  await winner.context().close();
  await elsewhere.context().close();
  assert.deepEqual(errors, []);

  // Three people in browsers of their own, one of them in English, against three computers: one opens
  // a room, the others come by its link and one takes another seat, and all see the same battle, on
  // the server's turns. Nobody is seated opposite another, for that is where the computers sit.
  const people = [];

  // Three battles are drawn without a graphics card on the two cores of the CI: small windows make
  // that lighter, and a page that loads beside the other two may take most of a minute.
  const arrive = async (address, prepare) => {
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
      locale: 'uk-UA',
    });
    context.setDefaultTimeout(PATIENCE);
    const person = await context.newPage();

    if (prepare) {
      await person.addInitScript(prepare);
    }

    person.on('pageerror', (error) => errors.push(error.message));
    await person.goto(address, { waitUntil: 'networkidle' });
    people.push(person);
    return person;
  };

  const host = await arrive(online);
  await host.getByRole('button', { name: /Мережева гра/ }).click();
  await agree(host);
  await host.getByRole('button', { name: 'Створити бій' }).click();
  const invitation = await host.getByLabel('Посилання на кімнату').inputValue();
  // The room is in the list of the open ones until its host takes it out, and again when he wishes.
  const listed = host.getByLabel('Показувати у списку відкритих боїв');
  await host.waitForFunction(() => document.querySelector('input[name=shown]').checked);
  await host.locator('select[name=netTeams]').selectOption('vsai');
  await host.locator('select[name=netDifficulty]').selectOption('immortal');
  // The answers of the guest's computers can be held back for longer than the others will wait.
  const guest = await arrive(invitation.replace(url, `${url}en/`), () => {
    const listen = Worker.prototype.addEventListener;
    Worker.prototype.addEventListener = function (type, heed, ...rest) {
      const late = (event) => {
        const answer = () => heed.call(this, event);

        if (window.held) {
          window.held.push(answer);
        } else {
          answer();
        }
      };
      return listen.call(this, type, type === 'message' ? late : heed, ...rest);
    };
  });
  // Who comes by a link is asked as well.
  await agree(guest, /agree to them/, 'Continue');
  await guest.getByLabel('Your name').fill('Marquis');
  await guest.getByLabel('Your name').press('Tab');
  // By the list, though the link has filled in the code: the host has no name but his colour.
  const row = guest.locator('.room');
  await row.getByText('1 of 8 players').waitFor();
  await guest.getByText('Online: 2').waitFor();
  // Summary HTTP endpoint reports online and open room counts.
  const summary = await (await fetch(`http://127.0.0.1:${NET_PORT}/net?summary=1`)).json();
  assert.equal(summary.online, 2);
  assert.equal(summary.open.length, 1);
  // Direct invite reaches a free named player and can be declined before joining via the list.
  await host.locator('.invitees').getByRole('button', { name: 'Запросити' }).click();
  await guest.locator('.invite--direct').waitFor();
  await guest.locator('.invite--direct').getByRole('button', { name: 'Decline' }).click();
  await listed.uncheck();
  await guest.getByText('No battles are open right now').waitFor();
  await listed.check();
  await row.getByRole('button', { name: 'Join' }).click();
  await host.locator('.seats').getByText('Marquis').waitFor();
  // The Rank and Level are beside each name.
  assert.equal(await host.getByText('1.1', { exact: true }).count(), 2);
  // Ready check and room chat work before starting.
  await guest.getByRole('button', { name: 'Ready' }).click();
  await host.getByText('Усі готові до бою.').waitFor();
  await guest.locator('input[name=chat]').fill('gl hf');
  await guest.getByRole('button', { name: 'Send' }).click();
  await host.getByText('gl hf').waitFor();
  // The chat follows its last line, however many rows that takes.

  for (const word of ['first', 'second', 'third']) {
    await guest.locator('input[name=chat]').fill(`${word} `.repeat(30));
    await guest.getByRole('button', { name: 'Send' }).click();
    await host.getByText(`${word} ${word}`).waitFor();
  }

  await host.waitForFunction(() => {
    const log = document.querySelector('.chat__log');
    return log.scrollTop > 0 && log.scrollHeight - log.scrollTop - log.clientHeight < 2;
  });
  // The third can have his line cut.
  const third = await arrive(invitation, () => {
    window.lines = [];
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        window.lines.push(this);
      }
    };
  });
  await agree(third);
  await third.getByText('Marquis').waitFor();
  await third.getByRole('button', { name: 'Увійти', exact: true }).click();
  await third.getByRole('button', { name: 'Пересісти: Блакитний' }).click();
  await host.getByRole('button', { name: 'Пересісти: Пурпуровий' }).waitFor();
  await host.getByRole('button', { name: 'Почати бій' }).click();
  await host.locator('.countdown').waitFor();
  await Promise.all(people.map((p) => p.waitForFunction(() => window.ns?.world.tick > 5)));
  // In-battle chat opens with F3 and delivers messages to the battle log.
  await guest.keyboard.press('F3');
  await guest.locator('.battle-chat input[name=chat]').fill('battle hello');
  await guest.locator('.battle-chat').getByRole('button', { name: 'Send' }).click();
  await host.locator('.log').getByText('battle hello').waitFor();
  await guest.locator('.battle-chat__close').click();
  await guest.locator('.battle-chat').waitFor({ state: 'hidden' });
  // A fourth visitor can spectate the ongoing battle from the hall.
  const spectator = await arrive(online);
  people.pop();
  // On a slow line he gives his name before the server's first word, and is known by it all the same.
  const named = Promise.withResolvers();
  let cut;
  await spectator.routeWebSocket(/\/net$/, (line) => {
    cut = () => line.close();
    const server = line.connectToServer();
    server.onMessage(async (said) => {
      await named.promise;
      line.send(said);
    });
  });
  await spectator.getByRole('button', { name: /Мережева гра/ }).click();
  await agree(spectator);
  await spectator.getByLabel('Ваше ім’я').fill('Argus');
  await spectator.getByLabel('Ваше ім’я').press('Tab');
  named.resolve();
  await spectator.locator('.people').getByText('Argus').waitFor();
  await spectator.locator('.room--live').getByRole('button', { name: 'Дивитися' }).click();
  await spectator.waitForFunction(
    () => window.ns?.ui.watching === true && window.ns?.world.tick > 5,
  );
  await spectator.getByText('Ви спостерігаєте за боєм').waitFor();
  // His line is not taken up again, but he is told where the battle is to be found.
  await cut();
  await spectator.getByRole('heading', { name: 'Немає зв’язку' }).waitFor();
  await spectator.getByText('у списку «Тривають бої»').waitFor();
  assert.equal(await spectator.getByText('Ви спостерігаєте за боєм').count(), 1);
  await spectator.context().close();

  // Each sends his Priest a step away, by the click that does it.
  const priests = (person) =>
    person.evaluate(() =>
      [1, 3, 7].map((id) => [ns.world.priestOf(id).x, ns.world.priestOf(id).y]),
    );
  const homes = await priests(host);
  assert.deepEqual(await priests(guest), homes);

  for (const person of people) {
    // A bare spot of his island two cells or more from him, wherever the map of this seed has one.
    const spot = await person.evaluate(() => {
      const { world, ui, camera, cameraTools } = window.ns;
      const priest = world.priestOf(ui.viewer);
      ui.selected = priest.id;

      for (let away = 24; away < 200; away += 8) {
        for (const [dx, dy] of [
          [0, 1],
          [1, 0],
          [-1, 0],
          [0, -1],
        ]) {
          const at = [innerWidth / 2 + dx * away, innerHeight / 2 + dy * away];
          const cell = cameraTools.cellAt(camera, ...at);
          const i = cell.y * 256 + cell.x;
          const far = Math.max(Math.abs(cell.x - priest.x), Math.abs(cell.y - priest.y)) >= 2;

          if (far && world.terrain[i] === 1 && world.owner[i] === ui.viewer && !world.occupant[i]) {
            return at;
          }
        }
      }

      return null;
    });
    assert.ok(spot, 'no room to walk');
    await person.mouse.click(...spot);
  }

  await Promise.all(
    people.map((p) =>
      p.waitForFunction(
        (at) =>
          at.every(([x, y], i) => {
            const priest = ns.world.priestOf([1, 3, 7][i]);
            return priest.x !== x || priest.y !== y;
          }),
        homes,
      ),
    ),
  );
  // Behind another tab there are no frames, and the battle goes on all the same, even after it has
  // had to wait for that player.
  await guest.evaluate(() => {
    Object.defineProperty(document, 'hidden', { get: () => true });
    window.held = [];
  });
  await host.getByText('Чекаємо, доки наздожене').waitFor();
  await guest.evaluate(() => {
    const { held } = window;
    window.held = undefined;
    held.forEach((answer) => answer());
  });
  await Promise.all(people.map((p) => p.waitForFunction(() => window.ns.world.tick > 110)));
  const hashes = await Promise.all(
    people.map((p) =>
      p.evaluate(() => ns.match.export().frames.filter(({ tick }) => tick === 50 || tick === 100)),
    ),
  );
  assert.equal(hashes[0].length, 2);
  assert.deepEqual(hashes[1], hashes[0]);
  assert.deepEqual(hashes[2], hashes[0]);
  // Each worked the computers' moves out for himself.
  const movers = await host.evaluate(() => [
    ...new Set(
      ns.match.export().frames.flatMap(({ commands }) => commands.map(({ player }) => player)),
    ),
  ]);
  assert.deepEqual(
    movers.sort((a, b) => a - b),
    [1, 2, 3, 4, 7, 8],
  );

  // One's line breaks and is whole again; another loads the page anew and comes back to the battle.
  await third.evaluate(() => window.lines.at(-1).close());
  await third.getByText('Зв’язок відновлено').waitFor();
  await guest.reload({ waitUntil: 'networkidle' });
  await guest.getByRole('button', { name: 'Back to the battle' }).click();
  await guest.waitForFunction(() => window.ns?.world.tick > 150);
  await Promise.all(people.map((p) => p.waitForFunction(() => window.ns.world.tick > 200)));
  const later = await Promise.all(
    people.map((p) =>
      p.evaluate(() => ns.match.export().frames.find(({ tick }) => tick === 200)?.hash),
    ),
  );
  assert.ok(later[0]);
  assert.deepEqual(later, [later[0], later[0], later[0]]);

  // One leaves, and the others fight on; when the last of them has left, the host plays by himself.
  await third.getByRole('button', { name: 'Меню' }).click();
  await third.getByRole('button', { name: 'До меню' }).click();
  await host.getByText('виходить із бою').waitFor();
  await third.getByRole('button', { name: /Сутичка/ }).waitFor();
  assert.equal(await third.getByRole('button', { name: 'Повернутися в бій' }).count(), 0);
  // A Draw takes the consent of all who are there: the guest offers it and goes, and is not asked.
  await guest.getByRole('button', { name: 'Menu' }).click();
  await guest.getByRole('button', { name: 'Declare a Draw' }).click();
  await host.getByText('пропонує нічию').waitFor();
  await guest.getByRole('button', { name: 'Menu' }).click();
  await guest.getByRole('button', { name: 'To menu' }).click();
  await host.getByText('Ви лишилися самі').waitFor();
  await host.getByRole('button', { name: 'Воювати далі' }).click();
  const alone = await host.evaluate(() => ns.world.tick);
  await host.waitForFunction((tick) => ns.world.tick > tick + 5, alone);
  await host.getByRole('button', { name: 'Меню' }).click();
  await host.getByRole('button', { name: 'Оголосити нічию' }).click();
  await host.getByRole('heading', { name: 'Нічия' }).waitFor();
  assert.equal(await host.evaluate(() => ns.world.winner), 0);
  await host.close();
  assert.deepEqual(errors, []);

  // Without a network: a browser that has opened the game once starts it with the server gone, in
  // either language, and plays. The last of the test, for it takes the server away.
  const traveller = await browser.newContext({ locale: 'uk-UA' });
  const offline = await traveller.newPage();
  await offline.goto(url, { waitUntil: 'networkidle' });
  await offline.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  server.kill();
  await assert.rejects(fetch(url));
  offline.on('pageerror', (error) => errors.push(error.message));

  await offline.goto(`${url}en/`);
  await offline.getByRole('button', { name: /Skirmish/ }).waitFor();
  await offline.goto(url);
  // The interface keeps the language last played in: none yet.
  await offline.getByRole('button', { name: /Сутичка/ }).click();
  await offline.getByRole('button', { name: 'Почати' }).click();
  await offline.waitForFunction(() => window.ns?.world.tick > 10);
  assert.deepEqual(errors, []);

  console.log(
    'Browser smoke passed: menu, assets, ticking, bridge redraw, production, orders, pause, minimap, camera, replay, ten minutes of battle as in Node, three against the computer over the network and a start without one.',
  );
} finally {
  await browser?.close();
  server.kill();
  battles.kill();
}
