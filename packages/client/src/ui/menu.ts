import { mount, unmount } from 'svelte';
import type { DefTable } from '@netstorm/sim';
import type { Atlas } from '../render/assets.js';
import type { Chapter } from '../game/campaign-data.js';
import type { Mission } from '../game/game-data.js';
import { doneMissions } from '../game/campaign.js';
import type { NetBattle } from '../match/net.js';
import { firstLanguage, loadOptions, saveOptions, type MatchOptions } from '../game/options.js';
import { typed, type MenuProps } from './contracts.js';
import Menu from './Menu.svelte';
import { setLocale } from '../paraglide/runtime.js';

/** What the player has chosen to play: by himself, or a battle the server has started. */
export interface Choice {
  options: MatchOptions;
  battle?: NetBattle;
}

/** Show the menu and resolve with what is chosen when a battle starts. */
export function showMenu(
  root: HTMLElement,
  texts: Record<'uk' | 'en', Mission[]>,
  campaign: Record<'uk' | 'en', Chapter[]>,
  defs: DefTable,
  atlas: Atlas,
  more: Pick<
    MenuProps,
    'muted' | 'sound' | 'onmovie' | 'server' | 'room' | 'rematch' | 'playSound' | 'onclearroom'
  >,
): Promise<Choice> {
  root.hidden = false;
  const initial = loadOptions(
    texts.en,
    firstLanguage(document.documentElement.lang, navigator.languages),
  );
  // The interface speaks the language last chosen, as the missions' texts do.
  setLocale(initial.lang, { reload: false });
  return new Promise((resolve) => {
    const start = (options: MatchOptions, battle?: NetBattle) => {
      saveOptions(options);
      void unmount(menu);
      root.hidden = true;
      resolve({ options, battle });
    };
    const menu = mount(typed<MenuProps, Record<string, never>>(Menu), {
      target: root,
      props: {
        missions: texts.en,
        translated: texts.uk,
        campaign,
        done: doneMissions(),
        defs,
        atlas,
        initial,
        ...more,
        onstart: start,
        onbattle: start,
      },
    });
  });
}
