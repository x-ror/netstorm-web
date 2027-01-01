import './styles.css';
import '@fontsource-variable/golos-text';
import { loadDefs } from '@netstorm/sim';
import { loadTextures, type Atlas } from './render/assets.js';
import { hotFeet, type Encyclopedia } from './game/unit-data.js';
import type { Chapter } from './game/campaign-data.js';
import type { Maps, Mission } from './game/game-data.js';
import { loadCode, syncAccount } from './game/account.js';
import { errorText, report, reportTo } from './game/report.js';
import { showMenu } from './ui/menu.js';
import { loadVolumes, saveVolumes, type VolumeKind } from './audio/volumes.js';
import { createSounds, type SoundIndex } from './audio/sound.js';
import { runMatch } from './match/match.js';
import { invitedTo, serverOf, type Rematch } from './match/net.js';
import { burners } from './render/burning.js';
import { m } from './paraglide/messages.js';

async function main() {
  const server = serverOf(location, import.meta.env.VITE_NET_SERVER);
  // Before anything is loaded: a game that does not start is worth knowing of too.
  reportTo(server);
  const [
    unitsRaw,
    maps,
    missions,
    translated,
    campaign,
    campaignUk,
    encyclopedia,
    encyclopediaUk,
    manifest,
    soundIndex,
  ] = await Promise.all([
    fetchJson<unknown>('data/units.json'),
    fetchJson<Maps>('data/maps.json'),
    fetchJson<Mission[]>('data/missions.json'),
    fetchJson<Mission[]>('data/missions-uk.json'),
    fetchJson<Chapter[]>('data/campaign.json'),
    fetchJson<Chapter[]>('data/campaign-uk.json'),
    fetchJson<Encyclopedia>('data/encyclopedia.json'),
    fetchJson<Encyclopedia>('data/encyclopedia-uk.json'),
    fetchJson<Atlas>('data/sprites.json'),
    fetchJson<SoundIndex>('data/sounds.json'),
  ]);
  const data = {
    defs: loadDefs(unitsRaw),
    hotFeet: hotFeet(unitsRaw),
    burning: burners(unitsRaw),
    maps,
    missions,
    textures: await loadTextures(manifest),
    atlas: manifest,
    sounds: createSounds(soundIndex, loadVolumes()),
  };
  keepForOffline();
  // "button.wav" on the buttons of menus and panels; a piece or a unit taken in hand has a sound of
  // its own.
  document.addEventListener('click', ({ target }) => {
    if (target instanceof Element && target.closest('button:not(.piece, .unit)')) {
      data.sounds.play('button');
    }
  });
  const menu = document.getElementById('menu')!;
  const game = document.getElementById('game')!;

  const texts = { en: missions, uk: translated };
  const books = { en: encyclopedia, uk: encyclopediaUk };
  // What is won goes to the player's account at once, if he has one.
  const onprogress = () => {
    if (server && loadCode()) {
      void syncAccount(server);
    }
  };
  // A friend's link leads to his room once; after that battle the menu is the menu again.
  let room = invitedTo(location.search);
  const leaveRoom = () => {
    const url = new URL(location.href);
    url.searchParams.delete('room');
    history.replaceState(null, '', url);
    room = '';
  };
  // The menus play ser22.mus over and over, as the original's do (FUN_00480850).
  const menuOf = (rematch?: Rematch) => {
    const play = () => data.sounds.music('ser22', true);
    play();
    return showMenu(menu, texts, { en: campaign, uk: campaignUk }, data.defs, data.atlas, {
      muted: data.sounds.muted,
      sound: {
        volumes: data.sounds.volumes,
        onvolume: (kind: VolumeKind, volume: number) => {
          data.sounds.setVolume(kind, volume);
          saveVolumes(data.sounds.volumes);
        },
      },
      onmovie: (playing) => (playing ? data.sounds.music(null) : play()),
      server,
      room,
      rematch,
      playSound: (name) => data.sounds.play(name),
      onclearroom: leaveRoom,
    });
  };
  let choice = await menuOf();

  for (;;) {
    // The missions in the language chosen; the same missions either way.
    const { options, battle } = choice;
    const told = { missions: texts[options.lang], encyclopedia: books[options.lang] };

    if (room) {
      leaveRoom();
    }

    const next = await runMatch(game, { ...data, ...told, onprogress }, options, battle);

    if (next === 'rematch' && battle?.room) {
      choice = await menuOf({ from: battle.room, settings: battle.settings });
    } else if (typeof next === 'string' && missions.some((mission) => mission.id === next)) {
      // "Next Mission" leads straight on to a mission, if the game has it; otherwise to the menu.
      choice = { options: { ...options, mission: next } };
    } else {
      choice = await menuOf();
    }
  }
}

/** Have the files of the game kept by the service worker, once the game itself has loaded. A browser
 * that will not have one plays from the network only. */
function keepForOffline(): void {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((error) => console.warn(error));
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`${response.status} ${url}`);
  }

  return response.json() as Promise<T>;
}

main().catch((error) => {
  console.error(error);
  report({ kind: 'error', message: errorText(error) });
  const menu = document.getElementById('menu')!;
  menu.hidden = false;
  menu.textContent = m.start_failed();
});
