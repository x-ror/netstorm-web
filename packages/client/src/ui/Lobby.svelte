<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { RULES_VERSION, TEAM_MODES, teamOf } from '@netstorm/sim';
  import {
    MAX_NAME,
    MAX_PLAYERS,
    PROTOCOL_VERSION,
    type Kit,
    type Refusal,
    type ServerMessage,
  } from '@netstorm/net';
  import { codeOf, inviteTo, Link, loadName, saveName, type Heard } from '../net.js';
  import { FURY_LABELS, normalizeOptions, settingsOf, TEAM_LABELS } from '../options.js';
  import { colourOf, cssColour } from '../owner-colours.js';
  import { loadProfile } from '../profile.js';
  import { COLOUR_NAMES } from '../setup.js';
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
    'no room': m.net_refused_no_room,
    full: m.net_refused_full,
    begun: m.net_refused_begun,
    busy: m.net_refused_busy,
    expired: m.net_refused_expired,
    late: m.net_lost,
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
  const teams = $derived(host ? options.teams : theirs.teams);
  /** The seats, each team's together; with everybody for himself, all in one. */
  const tables = $derived(
    (teams === 'free'
      ? [SEATS]
      : [0, 1].map((team) => SEATS.filter((id) => teamOf(id, teams) === team))
    ).map((ids) => ids.map((id) => ({ id, seat: room?.seats.find((taken) => taken.id === id) }))),
  );
  /** Whether those who sit are of two teams at least: somebody to fight. */
  const ready = $derived(new Set(room?.seats.map(({ id }) => teamOf(id, teams))).size > 1);

  const kit = (): Kit => ({
    name: name.trim() || m.net_name_default(),
    theme: options.theme,
    ...loadProfile(),
  });

  /** What a player is in the room, beside his name. */
  function rolesOf(id: number): string {
    const roles = [id === room?.you && m.net_you(), id === room?.host && m.net_host()];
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
    } else if (heard.t === 'start' && link) {
      const line = link;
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
          placeholder={m.net_name_default()}
          disabled={link !== null}
          bind:value={name}
        />
      </label>
    </div>
    {#if room}
      <h3>{m.net_players()}</h3>
      <div class="menu-form">
        <label>
          {m.menu_teams()}
          <select
            name="netTeams"
            disabled={!host}
            value={teams}
            onchange={({ currentTarget }) => {
              options.teams = TEAM_MODES.find((id) => id === currentTarget.value) ?? 'free';
            }}
          >
            {#each TEAM_MODES as id (id)}
              <option value={id}>{TEAM_LABELS[id]()}</option>
            {/each}
          </select>
        </label>
      </div>
      {#each tables as table, i (i)}
        {#if i > 0}
          <span class="versus">{m.menu_versus()}</span>
        {/if}
        <ul class="players">
          {#each table as { id, seat } (id)}
            <li class={{ empty: !seat }}>
              <i style:background={cssColour(id)}></i>
              {#if seat}
                <b>{seat.name}</b>
                <small>{[FURY_LABELS[seat.theme](), rolesOf(id)].filter(Boolean).join(', ')}</small>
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
        <BattleOptions bind:options />
      {:else}
        <BattleOptions options={theirs} fixed />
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
