<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    DIFFICULTIES,
    GAME_TYPES,
    hasComputers,
    RULES_VERSION,
    seatApart,
    teamOf,
  } from '@netstorm/sim';
  import {
    MAX_NAME,
    MAX_PLAYERS,
    PROTOCOL_VERSION,
    type Kit,
    type Refusal,
    type ServerMessage,
  } from '@netstorm/net';
  import {
    codeOf,
    inviteTo,
    Link,
    loadName,
    saveName,
    saveTicket,
    type Heard,
  } from '../match/net.js';
  import {
    DIFFICULTY_LABELS,
    FURY_LABELS,
    normalizeOptions,
    rankNote,
    settingsOf,
    TEAM_LABELS,
  } from '../game/options.js';
  import { COLOUR_NAMES, colourOf, cssColour, sideName } from '../render/owner-colours.js';
  import { loadProfile, standingOf, standingText } from '../game/profile.js';
  import { netLineUp } from '../game/setup.js';
  import { m } from '../paraglide/messages.js';
  import BattleOptions from './BattleOptions.svelte';
  import type { LobbyProps } from './contracts.js';
  import Furies from './Furies.svelte';

  let {
    server,
    room: invited,
    defs,
    atlas,
    options = $bindable(),
    onbattle,
  }: LobbyProps = $props();

  const REFUSALS: Record<Refusal, () => string> = {
    version: m.net_refused_version,
    rules: m.net_refused_rules,
    'no room': m.net_refused_no_room,
    full: m.net_refused_full,
    begun: m.net_refused_begun,
    busy: m.net_refused_busy,
    expired: m.net_refused_expired,
    late: m.net_lost,
    moved: m.net_lost,
    'bad message': m.net_lost,
  };

  let name = $state(loadName());
  let code = $state(untrack(() => invited));
  /** The line to the server, from the first knock until the battle takes it over. */
  let link: Link | null = $state.raw(null);
  /** The room, as the server last told of it. */
  let room: Extract<ServerMessage, { t: 'room' }> | null = $state.raw(null);
  let trouble = $state('');
  let copied = $state(false);

  const host = $derived(room !== null && room.you === room.host);
  const invitation = $derived(room ? inviteTo(room.room, location.href) : '');
  /** The host's options, as a guest sees them. */
  const theirs = $derived(room ? normalizeOptions({ ...options, ...room.settings }, []) : options);
  const mine = $derived(settingsOf(normalizeOptions(options, [])));
  const SEATS = Array.from({ length: MAX_PLAYERS }, (_, i) => i + 1);
  /** The options of the battle, whoever chooses them. */
  const battle = $derived(host ? options : theirs);
  const entrants = $derived(room ? netLineUp(room.seats, battle.gameType) : []);
  /** The seats, each team's together; with everybody for himself, all in one. The computers sit
   * opposite the people and leave when somebody takes their place. */
  const tables = $derived.by(() => {
    const all = SEATS.map((id) => ({ id, entrant: entrants.find((side) => side.id === id) }));
    const { gameType } = battle;

    if (gameType === 'free') {
      return [all];
    }

    const team = ({ id, entrant }: (typeof all)[number]) =>
      gameType === 'vsai' ? (entrant?.team ?? 0) : teamOf(id, gameType);
    return [0, 1].map((side) => all.filter((seat) => team(seat) === side));
  });
  /** Whether there are two people, and somebody to fight. */
  const ready = $derived(
    room !== null && room.seats.length > 1 && new Set(entrants.map(({ team }) => team)).size > 1,
  );

  const kit = (): Kit => {
    const { rank, known, altarLevel } = loadProfile();
    return {
      name: name.trim(), // without one he goes by the colour of his side
      theme: options.theme,
      known,
      altarLevel,
      rank,
    };
  };

  /** The Rank and Level beside a player's name, as the original writes them: 1.43. */
  function standing(id: number): string {
    const seat = room?.seats.find((taken) => taken.id === id);
    return seat ? standingOf(defs, seat) : '';
  }

  /** What a player is in the room, beside his name. */
  function rolesOf({ id, theme, computer }: (typeof entrants)[number]): string {
    const roles = [
      FURY_LABELS[theme](),
      computer && m.net_computer(),
      id === room?.you && m.net_you(),
      id === room?.host && m.net_host(),
    ];
    return roles.filter(Boolean).join(', ');
  }

  function hangUp(): void {
    link?.close();
    link = null;
    room = null;
  }

  function hear(heard: Heard): void {
    if (heard.t === 'room') {
      room = heard;
    } else if (heard.t === 'start' && link && room) {
      const line = link;
      const ticket = { room: room.room, key: heard.key };
      line.hold(ticket);
      saveTicket(ticket);
      // The battle listens from here on; the lobby must not hang up on it.
      line.listen(null);
      link = null;
      onbattle({ you: heard.you, seats: heard.seats, settings: heard.settings, link: line });
    } else if (heard.t === 'refused') {
      trouble = REFUSALS[heard.why]?.() ?? m.net_lost();
      hangUp();
    } else if (heard.t === 'lost') {
      trouble = m.net_lost();
      hangUp();
    }
  }

  function call(where: { t: 'open' } | { t: 'join'; room: string }): void {
    saveName(name.trim());
    trouble = '';
    copied = false;
    link = new Link(server);
    link.listen(hear);
    const hello = { protocol: PROTOCOL_VERSION, rules: RULES_VERSION, kit: kit() };
    link.say(where.t === 'open' ? { ...where, ...hello, settings: mine } : { ...where, ...hello });
  }

  const join = (): void => {
    if (code.trim() && !link) {
      call({ t: 'join', room: codeOf(code) });
    }
  };

  // What is changed in the room is told to the others.
  $effect(() => {
    const seat = room?.seats.find(({ id }) => id === room?.you);

    if (seat && seat.theme !== options.theme) {
      link?.say({ t: 'kit', kit: { ...untrack(kit), theme: options.theme } });
    }
  });

  $effect(() => {
    if (room && host && JSON.stringify(room.settings) !== JSON.stringify(mine)) {
      link?.say({ t: 'settings', settings: mine });
    }
  });

  // Against the computer nobody sits opposite another player while there is another place for him.
  $effect(() => {
    if (room && battle.gameType === 'vsai') {
      const seat = seatApart(
        room.seats.map(({ id }) => id),
        room.you,
      );

      if (seat !== null) {
        link?.say({ t: 'sit', seat });
      }
    }
  });

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(invitation);
      copied = true;
    } catch {
      // The link stands beside the button, to be copied by hand.
    }
  }

  onDestroy(hangUp);
</script>

<div class="skirmish lobby">
  <div class="column">
    <h3>{m.menu_your_fury()}</h3>
    <Furies name="theme" {defs} {atlas} bind:value={options.theme} />
    <div class="menu-form">
      <label>
        {m.net_name()}
        <input
          name="playerName"
          type="text"
          maxlength={MAX_NAME}
          autocomplete="nickname"
          placeholder={m.net_name_none()}
          disabled={link !== null}
          bind:value={name}
        />
      </label>
    </div>
    {#if !room}
      <p class="muted">{standingText(defs)}</p>
    {/if}
    {#if room}
      <h3>{m.net_players()}</h3>
      <div class="menu-form">
        <label>
          {m.menu_teams()}
          <select
            name="netTeams"
            disabled={!host}
            value={battle.gameType}
            onchange={({ currentTarget }) => {
              options.gameType = GAME_TYPES.find((id) => id === currentTarget.value) ?? 'free';
            }}
          >
            {#each GAME_TYPES as id (id)}
              <option value={id}>{TEAM_LABELS[id]()}</option>
            {/each}
          </select>
        </label>
        {#if hasComputers(battle.gameType)}
          <label>
            {m.menu_ai_difficulty()}
            <select
              name="netDifficulty"
              disabled={!host}
              value={battle.difficulty}
              onchange={({ currentTarget }) => {
                options.difficulty =
                  DIFFICULTIES.find((id) => id === currentTarget.value) ?? 'knight';
              }}
            >
              {#each DIFFICULTIES as id (id)}
                <option value={id}>{DIFFICULTY_LABELS[id]()}</option>
              {/each}
            </select>
            <small>{rankNote(battle.difficulty)}</small>
          </label>
        {/if}
      </div>
      {#each tables as table, i (i)}
        {#if i > 0}
          <span class="versus">{m.menu_versus()}</span>
        {/if}
        <ul class="players">
          {#each table as { id, entrant } (id)}
            <li class={{ empty: !entrant }}>
              <i style:background={cssColour(id)}></i>
              {#if entrant}
                <b>
                  {#if !entrant.computer}
                    <span class="muted">{standing(id)}</span>
                  {/if}
                  {sideName(entrant)}
                </b>
                <small>{rolesOf(entrant)}</small>
              {:else}
                <button
                  type="button"
                  aria-label={m.net_seat_take({ colour: COLOUR_NAMES[colourOf(id)]() })}
                  onclick={() => link?.say({ t: 'sit', seat: id })}
                >
                  {m.net_seat_free()}
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/each}
      {#if host}
        <button
          type="button"
          class="primary"
          disabled={!ready}
          onclick={() => link?.say({ t: 'begin' })}
        >
          {m.menu_start()}
        </button>
        {#if !ready}
          <p class="awaiting">
            {room.seats.length < 2 ? m.net_awaiting_player() : m.net_one_team()}
          </p>
        {/if}
      {:else}
        <p class="awaiting">{m.net_awaiting_host()}</p>
      {/if}
    {/if}
  </div>
  <div class="column">
    {#if room}
      <h3>{m.net_room()}</h3>
      <p class="room-code">{room.room}</p>
      {#if room.seats.length < MAX_PLAYERS}
        <p>{m.net_invite()}</p>
        <div class="invitation">
          <input type="text" readonly value={invitation} aria-label={m.net_link()} />
          <button type="button" onclick={copy}>{copied ? m.net_copied() : m.net_copy()}</button>
        </div>
      {/if}
      <h3>{m.menu_battle_options()}</h3>
      {#if host}
        <BattleOptions bind:options shared />
      {:else}
        <BattleOptions options={theirs} fixed shared />
      {/if}
    {:else}
      <h3>{m.net_new()}</h3>
      <p>{m.net_new_note()}</p>
      <button
        type="button"
        class="primary"
        disabled={link !== null}
        onclick={() => call({ t: 'open' })}
      >
        {m.net_open()}
      </button>
      <h3>{m.net_friend()}</h3>
      <div class="menu-form">
        <label>
          {m.net_code()}
          <input
            name="room"
            type="text"
            class="code"
            maxlength="12"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            bind:value={code}
            onkeydown={(event) => event.key === 'Enter' && join()}
          />
        </label>
      </div>
      <button type="button" class="primary" disabled={link !== null || !code.trim()} onclick={join}>
        {m.net_join()}
      </button>
    {/if}
    <p class="trouble" role="status">{link && !room ? m.net_connecting() : trouble}</p>
  </div>
</div>
