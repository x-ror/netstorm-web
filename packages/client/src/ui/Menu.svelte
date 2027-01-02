<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { DIFFICULTIES, SIDE_COUNTS, TEAM_MODES } from '@netstorm/sim';
  import type { Mission } from '../game/game-data.js';
  import {
    CAMPAIGN_LEVEL_LABELS,
    CAMPAIGN_LEVELS,
    DIFFICULTY_LABELS,
    MAX_SEED,
    normalizeOptions,
    rankNote,
    TEAM_LABELS,
    type MatchOptions,
  } from '../game/options.js';
  import { lineUp } from '../game/setup.js';
  import { fetchSummary, type ServerSummary } from '../match/net.js';
  import { loadCode, syncAccount } from '../game/account.js';
  import { doneMissions } from '../game/campaign.js';
  import type { MenuProps } from './contracts.js';
  import Account from './Account.svelte';
  import Agreement from './Agreement.svelte';
  import BattleOptions from './BattleOptions.svelte';
  import Furies from './Furies.svelte';
  import Intro from './Intro.svelte';
  import LineUp from './LineUp.svelte';
  import Lobby from './Lobby.svelte';
  import Return from './Return.svelte';
  import UnitIcon from './UnitIcon.svelte';
  import Volume from './Volume.svelte';
  import { knowledgeOf } from '../game/knowledge.js';
  import { hasAgreed } from '../game/agreement.js';
  import { m } from '../paraglide/messages.js';
  import { loadProfile, standingText } from '../game/profile.js';
  import { setLocale } from '../paraglide/runtime.js';

  let {
    missions: english,
    translated,
    campaign,
    done,
    defs,
    atlas,
    initial,
    muted,
    sound,
    onmovie,
    onstart,
    server,
    room,
    rematch,
    playSound,
    onclearroom,
    onbattle,
  }: MenuProps = $props();

  /** Names a mission file gives where it names no one. */
  const GENERIC_ENEMIES: ReadonlySet<string> = new Set(['player', 'суперник']);

  /** The missions completed, more of them once the account has told of those won elsewhere. */
  let completed = $state.raw(untrack(() => done));
  let won = $state.raw(loadProfile());

  function progressed(): void {
    completed = doneMissions();
    won = loadProfile();
    chooseLevel();
  }

  onMount(() => {
    if (server && loadCode()) {
      void syncAccount(server).then(progressed);
    }
  });

  let options: MatchOptions = $state(untrack(() => ({ ...initial })));
  // The same missions in the language chosen; a mission keeps its id in both.
  const missions = $derived(options.lang === 'en' ? english : translated);
  const mission = $derived(missions.find((entry) => entry.id === options.mission));
  /** The chapters at the difficulty chosen, in the language chosen; the lessons at any. */
  const chapters = $derived(
    (options.lang === 'en' ? campaign.en : campaign.uk).filter(
      ({ difficulty }) => difficulty === null || difficulty === options.campaignLevel,
    ),
  );
  const byId = $derived(new Map(missions.map((entry) => [entry.id, entry])));

  /** A mission can be played once those before it are done, as the original's checklist has
   * it ($Checked=…,{DonePrevious}). */
  function open(entry: { after: readonly string[] }): boolean {
    return entry.after.every((id) => completed.has(id));
  }

  /** At another difficulty, or where the mission chosen cannot be played any more, the first one not
   * yet done that can. */
  function chooseLevel(): void {
    const all = chapters
      .filter((chapter) => chapter.difficulty !== null)
      .flatMap((chapter) => chapter.missions);
    const next = all.find((entry) => open(entry) && !completed.has(entry.id)) ?? all[0];

    const chosen = chapters
      .flatMap((chapter) => chapter.missions)
      .find((entry) => entry.id === options.mission);

    if (next && !(chosen && open(chosen))) {
      options.mission = next.id;
    }
  }

  /** Pixels at the edge of the list in which its rows may fade out. */
  const FADED_EDGE = 28;
  let list: HTMLElement | undefined = $state();
  /** The briefing, or the Knowledge the mission gives ("Review Knowledge"). */
  let view: 'briefing' | 'knowledge' = $state('briefing');
  /** The title screen with its categories, or one of them opened. Whoever comes by a friend's link
   * or a rematch is at the network screen at once. */
  let pendingRematch = $state.raw(untrack(() => rematch));
  let screen: 'main' | 'missions' | 'skirmish' | 'network' | 'account' | 'settings' = $state(
    untrack(() => (server && (room || rematch) ? 'network' : 'main')),
  );
  /** The network game and the accounts are for those who have agreed to the rules. */
  let agreed = $state(hasAgreed());
  /** What the page opened shows: its own screen, or first the rules to be agreed to. */
  const page = $derived(
    (screen === 'network' || screen === 'account') && !agreed ? 'agreement' : screen,
  );
  const policy = $derived(options.lang === 'en' ? 'en/policy/' : 'policy/');
  let summary: ServerSummary | null = $state.raw(null);

  $effect(() => {
    if (!server || screen !== 'main') {
      return;
    }

    let cancelled = false;
    void fetchSummary(server).then((next) => {
      if (!cancelled) {
        summary = next;
      }
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (screen !== 'network' && pendingRematch) {
      pendingRematch = undefined;
    }
  });

  const networkNote = $derived.by(() => {
    if (summary && summary.rooms > 0) {
      return m.menu_network_live_rooms({ online: summary.online, rooms: summary.rooms });
    }

    if (summary && summary.online > 0) {
      return m.menu_network_live({ online: summary.online });
    }

    return m.menu_network_note();
  });

  /** The introduction of the original plays over the title screen. */
  let movie = $state(false);
  /** Whether the player is currently sitting inside a network room. */
  let inRoom = $state(false);

  function showMovie(playing: boolean): void {
    movie = playing;
    onmovie(playing);
  }

  const newSeed = (): number => Math.floor(Math.random() * MAX_SEED) + 1;

  /** Escape goes back from a category to the title screen, unless editing a field or sitting in a
   * network room. */
  function back(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || screen === 'main') {
      return;
    }

    if (event.target instanceof HTMLElement && event.target.matches('input, textarea, select')) {
      return;
    }

    if (screen === 'network' && inRoom) {
      return;
    }

    screen = 'main';
  }

  const known = $derived(knowledgeOf(defs, mission, options.theme));
  const KNOWN_ICON = 40;

  // The interface follows the language of the missions' texts, set before the menu is drawn anew.
  $effect.pre(() => {
    setLocale(options.lang, { reload: false });
    document.documentElement.lang = options.lang;
  });

  // The chosen mission is kept in view, when the menu opens and whenever it changes. Only the
  // list scrolls: scrollIntoView would scroll the whole menu too where it is taller than the window.
  $effect(() => {
    const chosen = options.mission;
    const label = list?.querySelector(`input[value="${CSS.escape(chosen)}"]`)?.closest('label');
    // The first mission of a chapter is shown with the chapter's name, clear of the list's faded edge.
    const heading = label?.previousElementSibling;
    const row = heading?.matches('h4') ? (heading as HTMLElement) : label;

    if (!list || !row) {
      return;
    }

    // Measured in the list's own layout: while the menu comes in, it is scaled on the screen.
    const top = row.offsetTop - FADED_EDGE;

    // A hidden mission comes up to the top.
    if (
      top < list.scrollTop
      || row.offsetTop + row.offsetHeight + FADED_EDGE > list.scrollTop + list.clientHeight
    ) {
      list.scrollTop = top;
    }
  });

  let form: HTMLFormElement | undefined = $state();

  // Each screen opens at its top, whatever the one before was scrolled to.
  $effect(() => {
    void screen;
    form?.parentElement?.scrollTo(0, 0);
  });

  function enemyOf(entry: Mission): string {
    const name = entry.enemy.trim();
    return name && !GENERIC_ENEMIES.has(name.toLowerCase()) ? name : '';
  }

  function start(event: SubmitEvent): void {
    event.preventDefault();

    // There the battle starts when the server says so.
    if (screen === 'network') {
      return;
    }

    // The page the battle is started from says what it is.
    const mode = screen === 'skirmish' ? 'skirmish' : 'mission';
    onstart(normalizeOptions({ ...options, mode }, missions));
  }
</script>

<svelte:window onkeydown={back} />

<form
  class={['menu__screen', { 'menu__screen--opened': screen !== 'main' }]}
  onsubmit={start}
  bind:this={form}
>
  {#key options.lang}
    <h1 class="visually-hidden">NetStorm: Islands At War</h1>

    {#if screen === 'main'}
      <nav class="sheet menu__sheet categories" aria-label={m.menu_title()}>
        {#if server}
          <Return
            {server}
            onbattle={(battle) => onbattle(normalizeOptions(options, missions), battle)}
          />
        {/if}
        <button type="button" class="category" onclick={() => (screen = 'missions')}>
          {m.menu_missions()}<small class="category__note">{m.menu_missions_note()}</small>
        </button>
        <button
          type="button"
          class="category"
          onclick={() => {
            screen = 'skirmish';
            // A fresh map each visit; the seed stays in the field to be kept or shared.
            options.seed = newSeed();
          }}
        >
          {m.menu_skirmish()}<small class="category__note">{m.menu_skirmish_note()}</small>
        </button>
        {#if server}
          <button
            type="button"
            class="category"
            onclick={() => {
              screen = 'network';
              options.seed = newSeed();
            }}
          >
            {m.menu_network()}<small class="category__note">{networkNote}</small>
          </button>
          <button type="button" class="category" onclick={() => (screen = 'account')}>
            {m.menu_account()}<small class="category__note">{m.menu_account_note()}</small>
          </button>
        {/if}
        <button type="button" class="category" onclick={() => (screen = 'settings')}>
          {m.menu_settings()}<small class="category__note">{m.menu_settings_note()}</small>
        </button>
        <button type="button" class="category" onclick={() => showMovie(true)}>
          {m.menu_intro()}<small class="category__note">{m.menu_intro_note()}</small>
        </button>
      </nav>
      {#if movie}
        <Intro lang={options.lang} {muted} onclose={() => showMovie(false)} />
      {/if}
    {:else}
      <section class="sheet menu__sheet page page--{page}">
        <header class="page__bar">
          <button type="button" class="button page__back" onclick={() => (screen = 'main')}>
            ← {m.menu_back()} <kbd>Esc</kbd>
          </button>
          <h2 class="page__title">
            {#if screen === 'missions'}
              {m.menu_missions()}
            {:else if screen === 'skirmish'}
              {m.menu_skirmish()}
            {:else if screen === 'network'}
              {m.menu_network()}
            {:else if screen === 'account'}
              {m.menu_account()}
            {:else}
              {m.menu_settings()}
            {/if}
          </h2>
        </header>

        {#if screen === 'missions'}
          <div class="missions">
            <div class="segmented missions__levels">
              {#each CAMPAIGN_LEVELS as level (level)}
                <label class="segmented__option">
                  <input
                    class="visually-hidden"
                    type="radio"
                    name="campaignLevel"
                    value={level}
                    bind:group={options.campaignLevel}
                    onchange={chooseLevel}
                  />
                  <span>{CAMPAIGN_LEVEL_LABELS[level]()}</span>
                </label>
              {/each}
            </div>
            <div class="missions__list fading" bind:this={list}>
              {#each chapters as chapter (chapter.id)}
                <h4 class="missions__chapter" title={chapter.text}>{chapter.name}</h4>
                {#each chapter.missions as step, i (step.id)}
                  {const entry = $derived(byId.get(step.id))}
                  {#if entry}
                    {const enemy = $derived(enemyOf(entry))}
                    <label class={['mission', { 'mission--locked': !open(step) }]}>
                      <input
                        class="visually-hidden"
                        type="radio"
                        name="mission"
                        value={entry.id}
                        disabled={!open(step)}
                        bind:group={options.mission}
                      />
                      <b class="mission__name"
                        >{i + 1}. {entry.title}{#if completed.has(entry.id)}
                          <span class="mission__done" title={m.menu_mission_done()}> ✓</span>
                        {/if}</b
                      >
                      {#if enemy}
                        <small class="mission__enemy">{enemy}</small>
                      {/if}
                    </label>
                  {/if}
                {/each}
              {/each}
            </div>
          </div>
          <div class="briefing">
            <div class="segmented briefing__tabs">
              <label class="segmented__option">
                <input
                  class="visually-hidden"
                  type="radio"
                  name="view"
                  value="briefing"
                  bind:group={view}
                />
                <span>{m.menu_briefing()}</span>
              </label>
              <label class="segmented__option">
                <input
                  class="visually-hidden"
                  type="radio"
                  name="view"
                  value="knowledge"
                  bind:group={view}
                />
                <span>{m.menu_knowledge()}</span>
              </label>
            </div>
            <h3 class="briefing__title">{mission?.title ?? ''}</h3>
            {#if view === 'briefing'}
              <pre class="briefing__text fading">{mission?.briefing ?? ''}</pre>
            {:else}
              <ul class="knowledge fading">
                {#each known as { def, name, kind } (def.id)}
                  <li class="knowledge__unit">
                    <UnitIcon {atlas} type={def.id} {name} size={KNOWN_ICON} />
                    <b>{name}</b>
                    <small class="knowledge__kind"
                      >{kind}{def.level ? ` · ${m.menu_level({ level: def.level })}` : ''}</small
                    >
                    <span class="knowledge__cost">{def.cost}</span>
                  </li>
                {/each}
              </ul>
            {/if}
            <button type="submit" class="button button--primary button--large briefing__start">
              {m.menu_start()}
            </button>
          </div>
        {:else if screen === 'skirmish'}
          <div class="columns">
            <div class="columns__column">
              <h3>{m.menu_your_fury()}</h3>
              <Furies name="theme" {defs} {atlas} bind:value={options.theme} />
              <p class="muted">{standingText(defs, won)}</p>
              <h3>{m.menu_opponent()}</h3>
              <Furies name="enemyTheme" {defs} {atlas} small bind:value={options.enemyTheme} />
              <div class="segmented">
                <label class="segmented__option">
                  <input
                    class="visually-hidden"
                    type="radio"
                    name="opponent"
                    value="ai"
                    bind:group={options.opponent}
                  />
                  <span>{m.menu_computer()}</span>
                </label>
                <label class="segmented__option">
                  <input
                    class="visually-hidden"
                    type="radio"
                    name="opponent"
                    value="idle"
                    bind:group={options.opponent}
                  />
                  <span>{m.menu_idle()}</span>
                </label>
                <label class="segmented__option">
                  <input
                    class="visually-hidden"
                    type="radio"
                    name="opponent"
                    value="watch"
                    bind:group={options.opponent}
                  />
                  <span>{m.menu_watch()}</span>
                </label>
              </div>
              <div class="form form--filled">
                <label class="form__field">
                  {m.menu_sides()}
                  <select class="input" name="sides" bind:value={options.sides}>
                    {#each SIDE_COUNTS as count (count)}
                      <option value={count}>{count}</option>
                    {/each}
                  </select>
                </label>
                <label class="form__field">
                  {m.menu_teams()}
                  <select
                    class="input"
                    name="teams"
                    disabled={options.sides === 2}
                    bind:value={options.teams}
                  >
                    {#each TEAM_MODES as id (id)}
                      <option value={id}>{TEAM_LABELS[id]()}</option>
                    {/each}
                  </select>
                </label>
                {#if options.opponent !== 'idle'}
                  <label class="form__field">
                    {m.menu_ai_difficulty()}
                    <select class="input" name="difficulty" bind:value={options.difficulty}>
                      {#each DIFFICULTIES as id (id)}
                        <option value={id}>{DIFFICULTY_LABELS[id]()}</option>
                      {/each}
                    </select>
                    <small class="form__note">{rankNote(options.difficulty)}</small>
                  </label>
                {/if}
              </div>
              {#if options.sides > 2}
                <LineUp entrants={lineUp(options)} />
              {/if}
            </div>
            <div class="columns__column">
              <h3>{m.menu_battle_options()}</h3>
              <BattleOptions bind:options />
              <div class="columns__foot">
                <button type="submit" class="button button--primary button--large">
                  {m.menu_start()}
                </button>
              </div>
            </div>
          </div>
        {:else if page === 'agreement'}
          <Agreement {policy} onagree={() => (agreed = true)} />
        {:else if screen === 'network' && server}
          <Lobby
            {server}
            {room}
            rematch={pendingRematch}
            {defs}
            {atlas}
            bind:options
            bind:inRoom
            {playSound}
            {onclearroom}
            onbattle={(battle) => onbattle(normalizeOptions(options, missions), battle)}
          />
        {:else if screen === 'account' && server}
          <Account {server} {defs} onprogress={progressed} />
        {:else}
          <div class="settings">
            <h3>{m.menu_language()}</h3>
            <div class="segmented">
              <label class="segmented__option">
                <input
                  class="visually-hidden"
                  type="radio"
                  name="lang"
                  value="uk"
                  bind:group={options.lang}
                />
                <span>Українська</span>
              </label>
              <label class="segmented__option">
                <input
                  class="visually-hidden"
                  type="radio"
                  name="lang"
                  value="en"
                  bind:group={options.lang}
                />
                <span>English</span>
              </label>
            </div>
            <h3>{m.hud_sound()}</h3>
            <Volume {...sound} />
          </div>
        {/if}
      </section>
    {/if}

    <!-- Where the network game is entered: a friend's link leads past the title screen. -->
    {#if server && (screen === 'main' || screen === 'network')}
      <p class="credit credit--records">
        {m.menu_records()} <a href={policy} target="_blank" rel="noopener">{m.menu_policy()}</a>
      </p>
    {/if}
    <p class="credit">{m.menu_credit()}</p>
  {/key}
</form>
