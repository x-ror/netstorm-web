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
    type Person,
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

  const DOING: Record<Person['doing'], () => string> = {
    free: m.net_doing_free,
    room: m.net_doing_room,
    battle: m.net_doing_battle,
  };

  let name = $state(loadName());
  let code = $state(untrack(() => invited));
  /** Milliseconds before the list of the open rooms is asked for again on a new line. */
  const RETRY_MS = 5000;
  /** Whether a battle of the player's own is to be in that list. */
  let shown = $state(true);
  /** The line to the server, from the moment the page is opened until the battle takes it over. */
  let link: Link | null = $state.raw(null);
  let retry: ReturnType<typeof setTimeout> | undefined;
  /** On his way into a room: he has knocked, and the server has not answered yet. */
  let knocking = $state(false);
  /** The open rooms and who is online, as the server last told of them; null without a server that
   * does. */
  let hall: Extract<ServerMessage, { t: 'hall' }> | null = $state.raw(null);
  /** The room, as the server last told of it. */
  let room: Extract<ServerMessage, { t: 'room' }> | null = $state.raw(null);
  let trouble = $state('');
  let copied = $state(false);

  const host = $derived(room !== null && room.you === room.host);
  /** Rooms of another version of the game cannot be entered from this one. */
  const open = $derived(hall?.rooms.filter(({ rules }) => rules === RULES_VERSION) ?? []);
  const named = $derived(hall?.people.filter((person) => person.name) ?? []);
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
    clearTimeout(retry);
    link?.close();
    link = null;
    room = null;
    knocking = false;
  }

  /** Look at the open rooms and be seen by the others. */
  function watch(): void {
    clearTimeout(retry);

    if (!link) {
      link = new Link(server);
      link.listen(hear);
    }

    link.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: name.trim() });
  }

  /** The line has ended, and why if the server has said it. The room or the knock on it is gone, and
   * the list is asked for anew. */
  function ended(why?: Refusal): void {
    if (room || knocking || why === 'version') {
      trouble = (why && REFUSALS[why]()) ?? m.net_lost();
    }

    hangUp();

    if (why === 'version' || why === 'bad message') {
      // The server is of before there was a list, or the page is: rooms are still entered by code.
      hall = null;
    } else if (!why || why === 'busy') {
      hall = null;
      retry = setTimeout(watch, RETRY_MS);
    } else {
      watch();
    }
  }

  function hear(heard: Heard): void {
    if (heard.t === 'hall') {
      hall = heard;
    } else if (heard.t === 'room') {
      // The one who has opened it says at once whether it is for everybody; a server of before, which
      // tells nothing of that, would hang up on him.
      if (knocking && heard.shown === false && heard.you === heard.host && shown) {
        link?.say({ t: 'show', shown });
      }

      knocking = false;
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
      ended(heard.why);
    } else if (heard.t === 'lost') {
      ended();
    }
  }

  function call(where: { t: 'open' } | { t: 'join'; room: string }): void {
    saveName(name.trim());
    trouble = '';
    copied = false;
    clearTimeout(retry);

    if (!link) {
      link = new Link(server);
      link.listen(hear);
    }

    knocking = true;
    const hello = { protocol: PROTOCOL_VERSION, rules: RULES_VERSION, kit: kit() };
    link.say(where.t === 'open' ? { ...where, ...hello, settings: mine } : { ...where, ...hello });
  }

  const enter = (where: string): void => {
    if (where && !knocking && !room) {
      call({ t: 'join', room: where });
    }
  };
  const join = (): void => enter(codeOf(code));

  function rename(): void {
    saveName(name.trim());

    if (link && hall) {
      watch();
    }
  }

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

  watch();
  onDestroy(hangUp);
</script>

{#snippet listing(checked: boolean, choose: (now: boolean) => void)}
  <label class="listing">
    <input
      type="checkbox"
      name="shown"
      {checked}
      onchange={({ currentTarget }) => choose(currentTarget.checked)}
    />
    {m.net_show()}
  </label>
{/snippet}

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
          disabled={knocking || room !== null}
          bind:value={name}
          onchange={rename}
        />
        {#if hall}
          <small>{m.net_name_seen()}</small>
        {/if}
      </label>
    </div>
    {#if !room}
      <p class="muted">{standingText(defs)}</p>
      {#if hall}
        <h3>{m.net_online({ count: hall.online })}</h3>
        {#if hall.online === 1}
          <p class="muted">{m.net_online_alone()}</p>
        {:else}
          <ul class="online">
            {#each named as { name: known, doing }, i (i)}
              <li><b>{known}</b> <small>{DOING[doing]()}</small></li>
            {/each}
            {#if hall.online > named.length}
              <li class="muted">{m.net_online_nameless({ count: hall.online - named.length })}</li>
            {/if}
          </ul>
        {/if}
      {/if}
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
      {#if host && room.shown !== undefined}
        {@render listing(room.shown, (now) => link?.say({ t: 'show', shown: now }))}
      {/if}
      <h3>{m.menu_battle_options()}</h3>
      {#if host}
        <BattleOptions bind:options shared />
      {:else}
        <BattleOptions options={theirs} fixed shared />
      {/if}
    {:else}
      {#if hall}
        <h3>{m.net_rooms()}</h3>
        {#if open.length}
          <ul class="rooms">
            {#each open as { room: where, host: owner, players } (where)}
              <li>
                <i style:background={cssColour(owner.id)}></i>
                <b><span class="muted">{standingOf(defs, owner)}</span> {sideName(owner)}</b>
                <small>
                  {FURY_LABELS[owner.theme]()},
                  {m.net_room_players({ players, seats: MAX_PLAYERS })}
                </small>
                <button
                  type="button"
                  disabled={knocking}
                  aria-label={m.net_room_join({ name: sideName(owner) })}
                  onclick={() => enter(where)}
                >
                  {m.net_join()}
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="muted">{m.net_rooms_none()}</p>
        {/if}
      {/if}
      <h3>{m.net_new()}</h3>
      <p>{m.net_new_note()}</p>
      {#if hall}
        {@render listing(shown, (now) => (shown = now))}
      {/if}
      <button type="button" class="primary" disabled={knocking} onclick={() => call({ t: 'open' })}>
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
      <button type="button" class="primary" disabled={knocking || !code.trim()} onclick={join}>
        {m.net_join()}
      </button>
    {/if}
    <p class="trouble" role="status">{knocking ? m.net_connecting() : trouble}</p>
  </div>
</div>
