/**
 * Draws the pictures a link to the game is shown with, and its icons, from the title picture
 * (packages/client/public/sprites/title.webp) and the texts of messages/{uk,en}.json:
 *
 *   public/social/{uk,en}-wide.jpg     1200 × 630, for most networks and messengers
 *   public/social/{uk,en}-square.jpg   1200 × 1200, for those that show a square
 *   public/icons/*, public/favicon.ico the O of the logo, the storm in it
 *
 *   node scripts/social-cards.mjs      after a change of the picture or the texts
 */
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const client = new URL('../packages/client/', import.meta.url);
const fonts = new URL('../node_modules/@fontsource-variable/golos-text/files/', import.meta.url);
const embed = async (url, type) => `url(data:${type};base64,${await readFile(url, 'base64')})`;

const title = await embed(new URL('public/sprites/title.webp', client), 'image/webp');
const faces = await Promise.all(
  [
    ['cyrillic', 'U+0301, U+0400-045F, U+0490-0491, U+2116'],
    ['latin', 'U+0000-00FF, U+2000-206F'],
  ].map(async ([name, range]) => {
    const file = await embed(new URL(`golos-text-${name}-wght-normal.woff2`, fonts), 'font/woff2');
    return `@font-face { font-family: Golos; font-weight: 400 900; src: ${file}; unicode-range: ${range}; }`;
  }),
);

const TITLE = { width: 1672, height: 941 };
/** Where the O of the logo is on the title picture. */
const RING = { x: 958, y: 208, radius: 128 };
const WIDTH = 1200;
const JPEG_QUALITY = 86;

/** The title picture with a plate of the menu's chart paper under it. */
function card({ height, plate, left, span, top, head, note }) {
  const scale = WIDTH / span;
  return (texts) => ({
    width: WIDTH,
    height,
    html: `<div style="position:absolute;inset:0;background:${title} ${-left * scale}px ${-top * scale}px / ${TITLE.width * scale}px auto no-repeat"></div>
      <div class="plate" style="height:${plate}px">
        <b style="font-size:${head}px">${texts.page_card}</b>
        <span style="font-size:${note}px">${texts.page_card_note}</span>
      </div>`,
  });
}

const CARDS = {
  wide: card({ height: 630, plate: 124, left: 0, span: 1672, top: 20, head: 46, note: 25 }),
  square: card({ height: 1200, plate: 272, left: 231, span: 1215, top: 0, head: 66, note: 33 }),
};

/** The O of the logo in a circle, on nothing or on the colour of the sky. */
function icon(size, { inset = 0, sky = false } = {}) {
  const drawn = size * (1 - 2 * inset);
  const scale = drawn / (2 * RING.radius);
  return {
    width: size,
    height: size,
    html: `<div style="position:absolute;inset:0;${sky ? 'background:#1d2a4a' : ''}"></div>
      <div style="position:absolute;left:${size * inset}px;top:${size * inset}px;width:${drawn}px;height:${drawn}px;border-radius:50%;
        background:${title} ${-(RING.x - RING.radius) * scale}px ${-(RING.y - RING.radius) * scale}px / ${TITLE.width * scale}px auto"></div>`,
  };
}

const STYLE = `${faces.join('\n')}
  body { margin: 0; font-family: Golos; }
  .plate { position: absolute; inset: auto 0 0; box-sizing: border-box; display: grid; align-content: center;
    justify-items: center; gap: 0.2em; color: #2f3d5c; text-align: center;
    background: repeating-radial-gradient(circle at 104% -60%, transparent 0 52px, rgba(47,61,92,.09) 52px 54px), #e9ede4; }
  .plate::before { content: ''; position: absolute; left: 0; right: 0; bottom: 100%; height: 14px;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='14'%3E%3Cpath d='M6 14 20 0l14 14z' fill='%231f5fbf'/%3E%3C/svg%3E") 50% 0 repeat-x; }
  .plate { border-top: 5px solid #1f5fbf; }
  .plate b { font-weight: 750; line-height: 1.1; letter-spacing: -0.01em; }
  .plate span { font-weight: 500; line-height: 1.25; color: #55617b; }`;

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
const page = await browser.newPage();

async function draw({ width, height, html }, options) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<style>${STYLE}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot(options);
}

const png = (picture) => draw(picture, { type: 'png', omitBackground: true });
const save = (name, content) => writeFile(new URL(`public/${name}`, client), content);

for (const lang of ['uk', 'en']) {
  const texts = JSON.parse(await readFile(new URL(`messages/${lang}.json`, client), 'utf8'));

  for (const [shape, make] of Object.entries(CARDS)) {
    const picture = await draw(make(texts), { type: 'jpeg', quality: JPEG_QUALITY });
    await save(`social/${lang}-${shape}.jpg`, picture);
  }
}

await save('icons/icon-192.png', await png(icon(192)));
await save('icons/icon-512.png', await png(icon(512)));
// Cut to the shape of the device: a home screen's icon has no clear corners.
await save('icons/maskable-512.png', await png(icon(512, { inset: 0.12, sky: true })));
await save('icons/apple-touch-icon.png', await png(icon(180, { inset: 0.06, sky: true })));
await save('favicon.ico', ico(await Promise.all([16, 32, 48].reduce(inTurn, []))));
await browser.close();

/** One page draws them all, so each waits for the one before. */
function inTurn(drawn, size) {
  const before = drawn.at(-1) ?? Promise.resolve();
  return [...drawn, before.then(async () => ({ size, data: await png(icon(size)) }))];
}

/** An .ico file of PNG pictures. */
function ico(pictures) {
  const HEADER = 6;
  const ENTRY = 16;
  const head = Buffer.alloc(HEADER + ENTRY * pictures.length);
  head.writeUInt16LE(1, 2); // an icon, not a cursor
  head.writeUInt16LE(pictures.length, 4);
  let offset = head.length;

  pictures.forEach(({ size, data }, i) => {
    const at = HEADER + ENTRY * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6); // bits a pixel
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });

  return Buffer.concat([head, ...pictures.map(({ data }) => data)]);
}
