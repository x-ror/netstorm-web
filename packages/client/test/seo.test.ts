import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { POLICY_DATE } from '../src/game/agreement.js';
import {
  HEAD_MARK,
  pageOf,
  policyOf,
  ROBOTS,
  SITE,
  sitemap,
  type Lang,
  type PageTexts,
} from '../seo.js';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const texts = (lang: Lang) => JSON.parse(read(`messages/${lang}.json`)) as PageTexts;
const LANGS: Lang[] = ['uk', 'en'];

/** The width and height a JPEG states in its frame header. */
function sizeOf(file: string): [number, number] {
  const bytes = readFileSync(new URL(`../public/${file}`, import.meta.url));
  let at = 2;

  while (bytes[at + 1] !== 0xc0 && bytes[at + 1] !== 0xc2) {
    at += 2 + bytes.readUInt16BE(at + 2);
  }

  return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
}

test('each language has a page that says what it is, with its own pictures', () => {
  const template = read('index.html');
  assert.ok(template.includes(HEAD_MARK));

  for (const lang of LANGS) {
    const page = pageOf(template, lang, texts(lang));
    const url = lang === 'uk' ? SITE : `${SITE}en/`;
    assert.ok(page.includes(`<html lang="${lang}">`));
    assert.ok(page.includes(`<link rel="canonical" href="${url}" />`));
    assert.ok(!page.includes(HEAD_MARK));
    assert.ok(sitemap().includes(`<loc>${url}</loc>`));

    // The pictures are there, of the size the page states.
    const cards = [
      ...page.matchAll(
        /og:image" content="([^"]+)"[\s\S]*?width" content="(\d+)"[\s\S]*?height" content="(\d+)"/g,
      ),
    ];
    assert.equal(cards.length, 2);

    for (const [, image, width, height] of cards) {
      assert.deepEqual(sizeOf(image!.replace(SITE, '')), [Number(width), Number(height)]);
    }

    // So is every file it names beside itself.
    for (const [, file] of page.matchAll(/<link [^>]*href="(?!http)([^"]+)"/g)) {
      assert.ok(existsSync(new URL(`../public/${file}`, import.meta.url)), file);
    }

    const [, data] = /ld\+json">(.+?)<\/script>/.exec(page)!;
    assert.equal((JSON.parse(data!) as { url: string }).url, url);
  }

  assert.ok(ROBOTS.includes(`${SITE}sitemap.xml`));
});

test('a search result has room for the title and the description', () => {
  for (const lang of LANGS) {
    assert.ok(texts(lang).page_title.length <= 60);
    assert.ok(texts(lang).page_description.length <= 160);
  }
});

test('a text cannot leave its attribute or the script', () => {
  const page = pageOf(read('index.html'), 'en', {
    page_title: 'a "b" <c>',
    page_description: '</script>$&',
    page_card_alt: '',
    menu_credit: '',
  });
  assert.ok(page.includes('<title>a &quot;b&quot; &lt;c&gt;</title>'));
  assert.ok(page.includes('\\u003c/script>$&"'));
});

test('the rules are told whole in each language, and lead to the other', () => {
  const [uk, en] = LANGS.map((lang) => policyOf(read(`policy/${lang}.html`), lang, POLICY_DATE));

  for (const page of [uk!, en!]) {
    assert.ok(page.includes(POLICY_DATE));
    assert.ok(!/\{\w+\}/.test(page), 'nothing left to fill in');
  }

  // The same sections, rows and points in both.
  const shape = (page: string) => page.match(/<(h2|li|tr|p)\b/g);
  assert.deepEqual(shape(uk!), shape(en!));
  assert.ok(uk!.includes('href="../en/policy/"') && en!.includes('href="../../policy/"'));
});
