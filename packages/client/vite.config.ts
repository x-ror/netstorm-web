import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { TEXTURES, parsePath, selectFrame, type Manifest } from './src/render/texture-selection.js';
import {
  encyclopediaOf,
  slimUnits,
  type Article,
  type Encyclopedia,
} from './src/game/unit-data.js';
import {
  inOrderOf,
  mapsOf,
  slimMaps,
  slimMissions,
  translateMissions,
} from './src/game/game-data.js';
import { campaignOf } from './src/game/campaign-data.js';
import { buildAtlas } from './atlas.js';
import { workerOf } from './offline.js';
import { POLICY_DATE } from './src/game/agreement.js';
import { pageOf, policyOf, policyPath, ROBOTS, sitemap, type Lang, type PageTexts } from './seo.js';

function readData(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
}

/** The trimmed data files the client loads, by published name. */
function gameData(): Record<string, unknown> {
  const maps = slimMaps(readData('maps'));
  // The original's texts, those of the tutorials told for our controls (data/missions.en.json).
  const english = translateMissions(readData('missions'), readData('missions.en'));
  const missions = slimMissions(english, maps);
  const ukrainian = translateMissions(english, readData('missions.uk'));
  const articles = readData('encyclopedia') as (Article & { types: string[] })[];
  return {
    units: slimUnits(readData('units')),
    maps: mapsOf(missions, maps),
    missions,
    // The same missions with their texts in Ukrainian (data/missions.uk.json), in the same order.
    'missions-uk': inOrderOf(missions, slimMissions(ukrainian, maps)),
    // The chapters of the campaign, with their texts in English and in Ukrainian.
    campaign: campaignOf(english),
    'campaign-uk': campaignOf(ukrainian),
    // What is told of each unit, in English and in Ukrainian.
    encyclopedia: encyclopediaOf(articles),
    'encyclopedia-uk': encyclopediaOf(articles, readData('encyclopedia.uk') as Encyclopedia),
  };
}

/** The atlases of the frames the scene loads, packed once. The complete extraction stays in
 * `public` as their source and is never served as it is. */
let packed: ReturnType<typeof buildAtlas> | undefined;

function atlases(): ReturnType<typeof buildAtlas> {
  if (packed) {
    return packed;
  }

  const manifest: Manifest = JSON.parse(
    readFileSync(new URL('./public/data/sprites.json', import.meta.url), 'utf8'),
  );
  const wanted = new Map<string, { file: string; offset?: [number, number] }>();

  for (const [key, type, gif, frame] of TEXTURES) {
    const entry = selectFrame(manifest, type, gif, frame);

    if (!entry) {
      continue; // some original definitions have no extracted frames
    }

    const found = parsePath(entry[1]);

    if (!found.file.startsWith('sprites/') || found.file.split('/').includes('..')) {
      throw new Error(`Invalid sprite path: ${found.file}`);
    }

    wanted.set(key, found);
  }

  packed = buildAtlas(wanted, (file) => readFileSync(new URL(`./public/${file}`, import.meta.url)));
  return packed;
}

function gameAssets(): Plugin {
  return {
    name: 'netstorm-game-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url?.split('?')[0] ?? '').replace(/^\//, '');
        const name =
          /^data\/(units|maps|missions|missions-uk|campaign|campaign-uk|encyclopedia|encyclopedia-uk)\.json$/.exec(
            path,
          )?.[1];

        if (name) {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(gameData()[name]));
        } else if (path === 'data/sprites.json') {
          atlases().then(({ atlas }) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(atlas));
          }, next);
        } else if (path.startsWith('sprites/atlas-')) {
          atlases().then(({ files }) => {
            res.setHeader('Content-Type', 'image/webp');
            res.end(files.get(path));
          }, next);
        } else {
          next();
        }
      });
    },
    async generateBundle() {
      const { atlas, files } = await atlases();

      for (const [fileName, source] of files) {
        this.emitFile({ type: 'asset', fileName, source });
      }

      this.emitFile({
        type: 'asset',
        fileName: 'data/sprites.json',
        source: JSON.stringify(atlas),
      });

      // The tile of the sky, which is drawn whole rather than taken from an atlas.
      this.emitFile({
        type: 'asset',
        fileName: SKY,
        source: readFileSync(new URL(`./public/${SKY}`, import.meta.url)),
      });

      // The picture behind the title screen: the title picture, repainted after the original's.
      this.emitFile({
        type: 'asset',
        fileName: TITLE,
        source: readFileSync(new URL(`./public/${TITLE}`, import.meta.url)),
      });

      // The sounds and their index, as scripts/sounds.py left them in `public`.
      const sounds = readFileSync(new URL('./public/data/sounds.json', import.meta.url), 'utf8');
      const heard = (JSON.parse(sounds) as { files: Record<string, [string, number]> }).files;
      this.emitFile({ type: 'asset', fileName: 'data/sounds.json', source: sounds });

      for (const [file] of Object.values(heard)) {
        this.emitFile({
          type: 'asset',
          fileName: file,
          source: readFileSync(new URL(`./public/${file}`, import.meta.url)),
        });
      }

      // The music, the introduction and the cursors, as scripts/music.py, scripts/intro.py and
      // scripts/cursors.py left them in `public`.
      for (const folder of ['music', 'movie', 'cursors']) {
        for (const file of readdirSync(new URL(`./public/${folder}`, import.meta.url))) {
          this.emitFile({
            type: 'asset',
            fileName: `${folder}/${file}`,
            source: readFileSync(new URL(`./public/${folder}/${file}`, import.meta.url)),
          });
        }
      }

      for (const [name, data] of Object.entries(gameData())) {
        this.emitFile({
          type: 'asset',
          fileName: `data/${name}.json`,
          source: JSON.stringify(data),
        });
      }
    },
  };
}

/** The pages of the game, `/` and `/en/`, and what is for those who only read them (seo.ts). */
function pages(): Plugin {
  const page = (html: string, lang: Lang) => {
    const texts = readFileSync(new URL(`./messages/${lang}.json`, import.meta.url), 'utf8');
    return pageOf(html, lang, JSON.parse(texts) as PageTexts);
  };
  const policy = (lang: Lang) =>
    policyOf(
      readFileSync(new URL(`./policy/${lang}.html`, import.meta.url), 'utf8'),
      lang,
      POLICY_DATE,
    );
  /** index.html as built, its files named, before it is made the page of a language. */
  let built = '';

  return {
    name: 'netstorm-pages',
    enforce: 'post',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url?.split('?')[0] ?? '')
          .replace(/^\//, '')
          .replace(/\/$/, '/index.html');
        const lang = (['uk', 'en'] as const).find((each) => policyPath(each) === path);

        if (lang) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(policy(lang));
        } else {
          next();
        }
      });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        built = html;
        return page(html, 'uk');
      },
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'en/index.html', source: page(built, 'en') });

      for (const lang of ['uk', 'en'] as const) {
        this.emitFile({ type: 'asset', fileName: policyPath(lang), source: policy(lang) });
      }

      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: ROBOTS });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap() });

      const drawn = ['icons', 'social'].flatMap((folder) =>
        readdirSync(new URL(`./public/${folder}`, import.meta.url)).map((f) => `${folder}/${f}`),
      );

      for (const fileName of ['favicon.ico', 'manifest.json', GOOGLE, ...drawn]) {
        const source = readFileSync(new URL(`./public/${fileName}`, import.meta.url));
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
  };
}

/** The service worker, that lists the files of the build as they were written (sw.js). */
function offline(): Plugin {
  return {
    name: 'netstorm-offline',
    apply: 'build',
    writeBundle({ dir }, bundle) {
      const read = (name: string) => readFileSync(join(dir!, name));
      const code = readFileSync(new URL('./sw.js', import.meta.url), 'utf8');
      writeFileSync(join(dir!, 'sw.js'), workerOf(Object.keys(bundle), read, code));
    },
  };
}

/** Proves to Google Search Console whose the site is; it is asked for again from time to time. */
const GOOGLE = 'google8b3f0c63605c66b2.html';
const SKY = 'sprites/sky.webp';
const TITLE = 'sprites/title.webp';

export default defineConfig(({ command }) => ({
  // Relative URLs let the build run from any path.
  base: './',
  publicDir: command === 'build' ? false : 'public',
  plugins: [
    // The texts of the interface, from messages/{locale}.json (inlang); the menu picks the locale.
    // The layout is the one `npm run i18n` writes into the same folder for the tests, which run
    // without Vite; the plugin's own default, virtual modules, would rewrite those files.
    paraglideVitePlugin({
      project: './project.inlang',
      outdir: './src/paraglide',
      outputStructure: 'message-modules',
      strategy: ['globalVariable', 'baseLocale'],
      emitTsDeclarations: true,
    }),
    // The panels around the map. A warning of the Svelte compiler stops the build, where the
    // compiler is what catches the mistakes of .svelte files; while editing it is only shown.
    svelte({
      onwarn(warning, warn) {
        if (command !== 'build') {
          warn(warning);
          return;
        }

        throw new Error(`${warning.filename}:${warning.start?.line}: ${warning.message}`);
      },
    }),
    gameAssets(),
    pages(),
    offline(),
  ],
  server: { fs: { allow: [fileURLToPath(new URL('../..', import.meta.url))] } },
  build: { target: 'es2022' },
}));
