/**
 * What search engines and messengers read of the game: the head of its two pages, `/` in Ukrainian
 * and `/en/` in English, robots.txt and sitemap.xml. They run no script, or not at once, so all of
 * it is in the HTML. Build-time only: used by vite.config.ts. The pictures are drawn by
 * scripts/social-cards.mjs, the texts are the `page_*` of messages/.
 */

export type Lang = 'uk' | 'en';
export type PageTexts = Record<
  'page_title' | 'page_description' | 'page_card_alt' | 'menu_credit',
  string
>;

/** The address the game is known by; a copy elsewhere (GitHub Pages) points here too. */
export const SITE = 'https://netstorm.x-ror.win/';
/** Where index.html has the head of the page put. */
export const HEAD_MARK = '<!-- head: seo.ts -->';

const LANGS: readonly Lang[] = ['uk', 'en'];
const URLS: Record<Lang, string> = { uk: SITE, en: `${SITE}en/` };
const LOCALES: Record<Lang, string> = { uk: 'uk_UA', en: 'en_US' };
const CARDS = [
  { shape: 'wide', width: 1200, height: 630 },
  { shape: 'square', width: 1200, height: 1200 },
] as const;

function escaped(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** Other languages of the same page, as a head or a sitemap lists them. */
function alternates(tag: 'link' | 'xhtml:link'): string[] {
  return [...LANGS, 'x-default' as const].map((lang) => {
    const url = URLS[lang === 'x-default' ? 'en' : lang];
    return `<${tag} rel="alternate" hreflang="${lang}" href="${url}" />`;
  });
}

function structured(lang: Lang, texts: PageTexts): string {
  const game = {
    '@context': 'https://schema.org',
    '@type': ['VideoGame', 'WebApplication'],
    name: 'NetStorm Web',
    description: texts.page_description,
    url: URLS[lang],
    image: CARDS.map(({ shape }) => `${SITE}social/${lang}-${shape}.jpg`),
    inLanguage: LANGS,
    genre: 'Real-time strategy',
    playMode: 'SinglePlayer',
    gamePlatform: 'Web browser',
    applicationCategory: 'GameApplication',
    operatingSystem: 'Any',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
    isBasedOn: {
      '@type': 'VideoGame',
      name: 'NetStorm: Islands At War',
      datePublished: '1997',
      author: { '@type': 'Organization', name: 'Titanic Entertainment' },
      publisher: { '@type': 'Organization', name: 'Activision' },
    },
  };
  // `<` would let a text close the script.
  return JSON.stringify(game).replaceAll('<', '\\u003c');
}

function headOf(lang: Lang, texts: PageTexts): string {
  const title = escaped(texts.page_title);
  const description = escaped(texts.page_description);
  const other = LANGS.filter((each) => each !== lang);
  const tags = [
    // The page of /en/ takes its files, and the data it fetches, from the folder above.
    ...(lang === 'uk' ? [] : ['<base href="../" />']),
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    `<link rel="canonical" href="${URLS[lang]}" />`,
    ...alternates('link'),
    '<meta name="theme-color" content="#1d2a4a" />',
    '<link rel="icon" href="favicon.ico" sizes="48x48" />',
    '<link rel="icon" href="icons/icon-192.png" type="image/png" sizes="192x192" />',
    '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png" />',
    '<link rel="manifest" href="manifest.json" />',
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="NetStorm Web" />',
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${URLS[lang]}" />`,
    `<meta property="og:locale" content="${LOCALES[lang]}" />`,
    ...other.map((each) => `<meta property="og:locale:alternate" content="${LOCALES[each]}" />`),
    // The wide one first: most take the first and look no further.
    ...CARDS.flatMap(({ shape, width, height }) => [
      `<meta property="og:image" content="${SITE}social/${lang}-${shape}.jpg" />`,
      '<meta property="og:image:type" content="image/jpeg" />',
      `<meta property="og:image:width" content="${width}" />`,
      `<meta property="og:image:height" content="${height}" />`,
      `<meta property="og:image:alt" content="${escaped(texts.page_card_alt)}" />`,
    ]),
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:image" content="${SITE}social/${lang}-wide.jpg" />`,
    `<script type="application/ld+json">${structured(lang, texts)}</script>`,
  ];
  return tags.join('\n    ');
}

/** The page in a language, of an index.html where HEAD_MARK still stands. */
export function pageOf(html: string, lang: Lang, texts: PageTexts): string {
  const credit = [texts.page_title, texts.page_description, texts.menu_credit];
  const told = credit.map((text) => `<p>${escaped(text)}</p>`).join('');
  return html
    .replace('<html lang="uk">', () => `<html lang="${lang}">`)
    .replace(HEAD_MARK, () => headOf(lang, texts))
    .replace('</body>', () => `  <noscript>${told}</noscript>\n  </body>`);
}

/** Where the players write to about their data, and where about errors of the game. */
const CONTACT = 'andriitymchenko@protonmail.com';
const ISSUES = 'https://github.com/x-ror/netstorm-web/issues';
const POLICY_TITLES: Record<Lang, string> = {
  uk: 'Правила й приватність · NetStorm Web',
  en: 'Rules and privacy · NetStorm Web',
};
const POLICY_STYLE = `body{max-width:760px;margin:0 auto;padding:32px 20px 64px;background:#e9ede4;color:#2f3d5c;font:16px/1.6 system-ui,sans-serif}
h1{font-size:28px;line-height:1.2}h2{margin-top:32px;font-size:20px}a{color:inherit}.date{color:#55617b}
table{width:100%;border-collapse:collapse;font-size:15px}th,td{padding:8px;border:1px solid #aeb5bb;text-align:left;vertical-align:top}`;

/** Where the page of the rules is, from the root of the site. */
export const policyPath = (lang: Lang): string => `${lang === 'uk' ? '' : 'en/'}policy/index.html`;

/** The page of the rules and of privacy in a language, of its text in policy/. It needs no script. */
export function policyOf(text: string, lang: Lang, date: string): string {
  const other = LANGS.find((each) => each !== lang)!;
  const up = lang === 'uk' ? '../' : '../../';
  const game = lang === 'uk' ? up : `${up}en/`;
  const said = text
    .replaceAll('{date}', date)
    .replaceAll('{contact}', CONTACT)
    .replaceAll('{issues}', ISSUES);
  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${POLICY_TITLES[lang]}</title>
    <link rel="canonical" href="${SITE}${policyPath(lang).replace('index.html', '')}" />
    <link rel="icon" href="${up}favicon.ico" />
    <style>${POLICY_STYLE}</style>
  </head>
  <body>
    <nav><a href="${game}">NetStorm Web</a> · <a href="${up}${policyPath(other).replace('index.html', '')}" hreflang="${other}">${other === 'uk' ? 'Українська' : 'English'}</a></nav>
    ${said}
  </body>
</html>
`;
}

export const ROBOTS = `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`;

export function sitemap(): string {
  const urls = LANGS.map((lang) =>
    ['  <url>', `    <loc>${URLS[lang]}</loc>`]
      .concat(alternates('xhtml:link').map((link) => `    ${link}`))
      .concat('  </url>')
      .join('\n'),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    '</urlset>\n',
  ].join('\n');
}
