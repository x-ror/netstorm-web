<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    DIFFICULTIES,
    GAME_TYPES,
    hasComputers,
    MAP_SIZES,
    RULES_VERSION,
    seatApart,
    teamOf,
  } from '@netstorm/sim';
  import {
    MAX_NAME,
    MAX_PLAYERS,
    MIN_ROOM_SIZE,
    PROTOCOL_VERSION,
    type ChatLine,
    type ClientMessage,
    type Kit,
    type Person,
    type Refusal,
    type ServerMessage,
    type Settings,
  } from '@netstorm/net';
  import {
    codeOf,
    inviteTo,
    isHost,
    Link,
    loadName,
    saveName,
    saveTicket,
    type Heard,
  } from '../match/net.js';
  import {
    applySettings,
    DIFFICULTY_LABELS,
    FURY_LABELS,
    MAP_MODE_LABELS,
    MAP_SIZE_LABELS,
    MAX_SEED,
    normalizeOptions,
    rankNote,
    settingsOf,
    SPELL_LABELS,
    TEAM_LABELS,
  } from '../game/options.js';
  import { COLOUR_NAMES, colourOf, cssColour, sideName } from '../render/owner-colours.js';
  import { loadProfile, standingOf, standingText } from '../game/profile.js';
  import { netLineUp } from '../game/setup.js';
  import { m } from '../paraglide/messages.js';
  import BattleOptions from './BattleOptions.svelte';
  import Chat from './Chat.svelte';
  import type { LobbyProps } from './contracts.js';
  import Furies from './Furies.svelte';

  let {
    server,
    room: invited,
    rematch,
    defs,
    atlas,
    options = $bindable(),
    inRoom = $bindable(false),
    playSound,
    onclearroom,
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
    kicked: m.net_refused_kicked,
    unwatchable: m.net_refused_unwatchable,
    late: m.net_lost,
    moved: m.net_lost,
    'bad message': m.net_lost,
  };

  const DOING: Record<Person['doing'], () => string> = {
    free: m.net_doing_free,
    room: m.net_doing_room,
    battle: m.net_doing_battle,
  };

  const RETRY_MS = 5000;
  const MAX_CLIENT_CHAT = 100;
  const PING_GOOD_MS = 80;
  const PING_MID_MS = 180;
  const SEATS = Array.from({ length: MAX_PLAYERS }, (_, i) => i + 1);
  const ROOM_SIZES = Array.from(
    { length: MAX_PLAYERS - MIN_ROOM_SIZE + 1 },
    (_, i) => i + MIN_ROOM_SIZE,
  );
  const baseTitle = document.title;

  let name = $state(loadName());
  let code = $state(untrack(() => invited));
  let inviteBanner = $state(untrack(() => Boolean(invited)));
  let pendingRematch = $state.raw(untrack(() => rematch));
  let autoShow = $state(true);
  /** Whether a battle of the player's own is to be in that list. */
  let shown = $state(true);
  let freeOnline: Person[] = $state([]);
  let sentInvites: Set<number> = $state(new Set());
  let incomingInvite: Extract<ServerMessage, { t: 'invited' }> | null = $state.raw(null);
  /** The line to the server, from the moment the page is opened until the battle takes it over. */
  let link: Link | null = $state.raw(null);
  let retry: ReturnType<typeof setTimeout> | undefined;
  let linkState: 'connecting' | 'online' | 'retrying' | 'legacy' = $state('connecting');
  /** On his way into a room: he has knocked, and the server has not answered yet. */
  let knocking = $state(false);
  /** The open rooms and who is online, as the server last told of them; null without a server that
   * does. */
  let hall: Extract<ServerMessage, { t: 'hall' }> | null = $state.raw(null);
  /** The room, as the server last told of it. */
  let room: Extract<ServerMessage, { t: 'room' }> | null = $state.raw(null);
  let hallChat: ChatLine[] = $state([]);
  let roomChat: ChatLine[] = $state([]);
  let ignored: Set<number> = $state(new Set());
  let unread = $state(false);
  let trouble = $state('');
  let copied = $state(false);

  const host = $derived(room !== null && isHost(room));
  const spectating = $derived(room !== null && room.you === 0);
  /** Rooms of another version of the game cannot be entered from this one. */
  const open = $derived(hall?.rooms.filter(({ rules }) => rules === RULES_VERSION) ?? []);
  const live = $derived(hall?.live?.filter(({ rules }) => rules === RULES_VERSION) ?? []);
  const otherVersion = $derived((hall?.rooms.length ?? 0) - open.length);
  const named = $derived(hall?.people.filter((person) => person.name) ?? []);
  const invitation = $derived(room ? inviteTo(room.room, location.href) : '');
  const roomCap = $derived(room?.size ?? MAX_PLAYERS);
  const hasRoomControls = $derived(room?.size !== undefined);
  const hasHallExtras = $derived(hall?.me !== undefined);
  const readySet = $derived(new Set(room?.ready ?? []));
  const guests = $derived(room ? room.seats.filter((seat) => seat.id !== room.host) : []);
  const readyCount = $derived(guests.filter((guest) => readySet.has(guest.id)).length);
  const allReady = $derived(guests.length > 0 && readyCount === guests.length);
  const amReady = $derived(room !== null && readySet.has(room.you));
  /** The host's options, as a guest sees them. */
  const theirs = $derived(room ? normalizeOptions({ ...options, ...room.settings }, []) : options);
  const mine = $derived(settingsOf(normalizeOptions(options, [])));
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

  function pingBand(ms: number): 'good' | 'mid' | 'bad' {
    if (ms <= PING_GOOD_MS) {
      return 'good';
    }

    return ms <= PING_MID_MS ? 'mid' : 'bad';
  }

  function startOrCancel(): void {
    if (!room) {
      return;
    }

    if (room.countdown !== undefined) {
      link?.say({ t: 'countdown', start: false });
    } else if (hasRoomControls) {
      link?.say({ t: 'countdown', start: true });
    } else {
      link?.say({ t: 'begin' });
    }
  }

  /** Extra details shown on an open room card or direct invite when sent by a newer server. */
  function settingsMeta(settings?: Settings): string {
    if (!settings) {
      return '';
    }

    const opts = normalizeOptions(settings, []);
    const mode = hasComputers(opts.gameType)
      ? `${TEAM_LABELS[opts.gameType]()} (${DIFFICULTY_LABELS[opts.difficulty]()})`
      : TEAM_LABELS[opts.gameType]();
    const sizeIndex = MAP_SIZES.indexOf(opts.mapSize);
    const size = MAP_SIZE_LABELS[sizeIndex]?.() ?? '';
    const map = size
      ? `${MAP_MODE_LABELS[opts.mapMode]()}, ${size}`
      : MAP_MODE_LABELS[opts.mapMode]();
    const parts = [mode, map];

    if (opts.spells !== 'none') {
      parts.push(SPELL_LABELS[opts.spells]());
    }

    return parts.join(' · ');
  }

  function appendChat(scope: 'hall' | 'room', line: ChatLine): void {
    const list = scope === 'room' ? roomChat : hallChat;
    const next = [...list, line];

    if (next.length > MAX_CLIENT_CHAT) {
      next.shift();
    }

    if (scope === 'room') {
      roomChat = next;
    } else {
      hallChat = next;
    }
  }

  function toggleIgnore(id: number): void {
    const next = new Set(ignored);

    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }

    ignored = next;
  }

  function sendChat(text: string): void {
    link?.say({ t: 'chat', text });
  }

  function notify(sound: string): void {
    playSound?.(sound);
  }

  function onVisibility(): void {
    if (!document.hidden) {
      unread = false;
    }
  }

  function sendInvite(to: number | undefined): void {
    if (to === undefined || sentInvites.has(to)) {
      return;
    }

    link?.say({ t: 'invite', to });
    const next = new Set(sentInvites);
    next.add(to);
    sentInvites = next;
  }

  function hangUp(): void {
    clearTimeout(retry);
    link?.close();
    link = null;
    room = null;
    roomChat = [];
    freeOnline = [];
    sentInvites = new Set();
    knocking = false;
    inRoom = false;
    unread = false;
    document.title = baseTitle;
  }

  /** Leave the current room and return to the open battles list on the same connection. */
  function leaveRoom(): void {
    if (!room) {
      return;
    }

    link?.say({ t: 'leave' });
    room = null;
    roomChat = [];
    freeOnline = [];
    sentInvites = new Set();
    knocking = false;
    trouble = '';
    copied = false;
    unread = false;
    document.title = baseTitle;
  }

  /** Look at the open rooms and be seen by the others. */
  function watch(): void {
    clearTimeout(retry);

    if (!link) {
      linkState = hall ? 'online' : 'connecting';
      link = new Link(server);
      link.listen(hear);
    }

    link.say({ t: 'watch', protocol: PROTOCOL_VERSION, name: name.trim() });
  }

  /** The line has ended, and why if the server has said it. The room or the knock on it is gone, and
   * the list is asked for anew. */
  function ended(why?: Refusal): void {
    if (room || knocking || why === 'version' || why === 'kicked') {
      trouble = (why && REFUSALS[why]?.()) ?? m.net_lost();
    }

    hangUp();

    if (why === 'version' || why === 'bad message') {
      // The server is of before there was a list, or the page is: rooms are still entered by code.
      hall = null;
      linkState = 'legacy';
    } else if (!why || why === 'busy') {
      hall = null;
      linkState = 'retrying';
      retry = setTimeout(watch, RETRY_MS);
    } else {
      watch();
    }
  }

  function handleRoom(heard: Extract<ServerMessage, { t: 'room' }>): void {
    const prev = room;
    const prevGuests = prev ? prev.seats.filter((seat) => seat.id !== prev.host) : [];
    const prevReadySet = new Set(prev?.ready ?? []);
    const prevAllReady =
      prevGuests.length > 0 && prevGuests.every((guest) => prevReadySet.has(guest.id));

    // The one who has opened it says at once whether it is for everybody; a server of before, which
    // tells nothing of that, would hang up on him. Rematch rooms start private by default.
    if (knocking && heard.shown === false && isHost(heard) && shown && autoShow) {
      link?.say({ t: 'show', shown });
    }

    autoShow = true;

    if (prev && !isHost(prev) && isHost(heard)) {
      // Preserve the room's settings when promoted to host so the settings $effect does not
      // overwrite them with this client's old local options.
      Object.assign(options, applySettings(options, heard.settings));
    }

    knocking = false;
    room = heard;

    if (heard.shown) {
      trouble = '';
    }

    if (prev && heard.seats.length > prev.seats.length) {
      notify('newwarnmessage');

      if (document.hidden) {
        unread = true;
      }
    }

    const nextGuests = heard.seats.filter((seat) => seat.id !== heard.host);
    const nextReadySet = new Set(heard.ready ?? []);
    const nextAllReady =
      nextGuests.length > 0 && nextGuests.every((guest) => nextReadySet.has(guest.id));

    if (prev && !prevAllReady && nextAllReady) {
      notify('getpiece');
    }

    if (heard.countdown !== undefined && heard.countdown !== prev?.countdown) {
      notify('button');
    }
  }

  function hear(heard: Heard): void {
    if (heard.t === 'hall') {
      hall = heard;
      linkState = 'online';

      if (pendingRematch && !room && !knocking) {
        const req = pendingRematch;
        pendingRematch = undefined;
        const fresh = { ...req.settings, seed: Math.floor(Math.random() * MAX_SEED) + 1 };
        Object.assign(options, applySettings(options, fresh));
        autoShow = false;
        trouble = '';
        knocking = true;

        if (heard.me !== undefined) {
          link?.say({
            t: 'rematch',
            protocol: PROTOCOL_VERSION,
            rules: RULES_VERSION,
            kit: kit(),
            from: req.from,
            settings: settingsOf(normalizeOptions(options, [])),
          });
        } else {
          call({ t: 'open' });
        }
      }
    } else if (heard.t === 'free') {
      freeOnline = heard.people;
    } else if (heard.t === 'unlisted') {
      trouble = m.net_unlisted();
      // Told anew, the room takes back the tick the player has just set.
      room = room && { ...room };
    } else if (heard.t === 'invited') {
      if (!room && heard.rules === RULES_VERSION) {
        incomingInvite = heard;
        notify('newwarnmessage');

        if (document.hidden) {
          unread = true;
        }
      }
    } else if (heard.t === 'room') {
      handleRoom(heard);
    } else if (heard.t === 'history') {
      if (heard.scope === 'room') {
        roomChat = heard.lines;
      } else {
        hallChat = heard.lines;
      }
    } else if (heard.t === 'chat') {
      const { t: _, scope, ...line } = heard;
      appendChat(scope, line);

      if (
        scope === 'room'
        && line.from !== hall?.me
        && document.hidden
        && !ignored.has(line.from)
      ) {
        unread = true;
        notify('newwarnmessage');
      }
    } else if (heard.t === 'watching' && link) {
      notify('getpiece');
      document.title = baseTitle;
      inRoom = false;
      const line = link;
      line.attend();
      line.listen(null);
      link = null;
      onbattle({
        you: heard.seats[0]!.id,
        seats: heard.seats,
        settings: heard.settings,
        link: line,
        room: heard.room,
        chat: heard.chat,
        me: heard.me,
        spectator: true,
      });
    } else if (heard.t === 'start' && link && room) {
      notify('getpiece');
      document.title = baseTitle;
      inRoom = false;
      const line = link;
      const ticket = { room: room.room, key: heard.key };
      line.hold(ticket);
      saveTicket(ticket);
      // The battle listens from here on; the lobby must not hang up on it.
      line.listen(null);
      link = null;
      onbattle({
        you: heard.you,
        seats: heard.seats,
        settings: heard.settings,
        link: line,
        room: room.room,
        chat: heard.chat,
        me: heard.me,
      });
    } else if (heard.t === 'refused') {
      ended(heard.why);
    } else if (heard.t === 'lost') {
      ended();
    }
  }

  /** Ask to be let into a room, whatever for. */
  function knock(message: ClientMessage): void {
    saveName(name.trim());
    trouble = '';
    copied = false;
    roomChat = [];
    incomingInvite = null;
    clearTimeout(retry);

    if (inviteBanner) {
      inviteBanner = false;
      onclearroom?.();
    }

    if (!link) {
      link = new Link(server);
      link.listen(hear);
    }

    knocking = true;
    link.say(message);
  }

  function call(where: { t: 'open' } | { t: 'join'; room: string }): void {
    const hello = { protocol: PROTOCOL_VERSION, rules: RULES_VERSION, kit: kit() };
    knock(where.t === 'open' ? { ...where, ...hello, settings: mine } : { ...where, ...hello });
  }

  function spectate(where: string): void {
    if (!where || knocking || room) {
      return;
    }

    knock({
      t: 'spectate',
      protocol: PROTOCOL_VERSION,
      rules: RULES_VERSION,
      room: where,
      name: name.trim(),
    });
  }

  const enter = (where: string): void => {
    if (where && !knocking && !room) {
      call({ t: 'join', room: where });
    }
  };
  const join = (): void => enter(codeOf(code));

  function rename(): void {
    saveName(name.trim());

    if (room) {
      link?.say({ t: 'kit', kit: kit() });
    } else if (link) {
      // Even before the first list has come: the server was asked for it by the name of before.
      watch();
    }
  }

  $effect(() => {
    inRoom = room !== null;
  });

  $effect(() => {
    if (room) {
      const prefix = unread ? '● ' : '';
      document.title = `${prefix}(${room.seats.length}/${roomCap}) ${baseTitle}`;
    } else {
      document.title = baseTitle;
    }
  });

  // Share Fury and standing in the online list once the server signals support via `hall.me`.
  $effect(() => {
    if (!room && hasHallExtras && link) {
      link.say({
        t: 'profile',
        theme: options.theme,
        standing: standingOf(defs, loadProfile()),
      });
    }
  });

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
    if (room && !spectating && battle.gameType === 'vsai') {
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

  document.addEventListener('visibilitychange', onVisibility);
  watch();
  onDestroy(() => {
    document.removeEventListener('visibilitychange', onVisibility);
    hangUp();
  });
</script>

{#snippet listing(checked: boolean, choose: (now: boolean) => void)}
  <label class="check">
    <input class="check__box" type="checkbox" name="shown" bind:checked={() => checked, choose} />
    {m.net_show()}
  </label>
{/snippet}

{#snippet friendJoin(highlighted: boolean)}
  <section class={['invite', { 'invite--framed': highlighted }]}>
    <h3 class="invite__title">{highlighted ? m.net_invited_title() : m.net_friend()}</h3>
    {#if highlighted}
      <p class="muted">{m.net_invited_note()}</p>
    {/if}
    <div class="form form--filled">
      <label class="form__field">
        {m.net_code()}
        <input
          name="room"
          type="text"
          class="input input--code"
          maxlength="12"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          bind:value={code}
          onkeydown={(event) => event.key === 'Enter' && join()}
        />
      </label>
    </div>
    <button
      type="button"
      class="button button--primary"
      disabled={knocking || !code.trim()}
      onclick={join}
    >
      {m.net_join()}
    </button>
  </section>
{/snippet}

<div class="columns">
  <div class="columns__column">
    <h3>{m.menu_your_fury()}</h3>
    <Furies name="theme" {defs} {atlas} bind:value={options.theme} />
    <div class="form form--filled">
      <label class="form__field">
        {m.net_name()}
        <input
          class="input"
          name="playerName"
          type="text"
          maxlength={MAX_NAME}
          autocomplete="nickname"
          placeholder={m.net_name_none()}
          disabled={knocking}
          bind:value={name}
          onchange={rename}
        />
        {#if hall}
          <small class="form__note">{m.net_name_seen()}</small>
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
          <ul class="people fading">
            {#each named as { name: known, doing, theme, standing: personStanding }, i (i)}
              <li class="people__person">
                {#if personStanding}
                  <span class="muted">{personStanding}</span>
                {/if}
                <b>{known}</b>
                <small class="muted">
                  {#if theme}
                    {FURY_LABELS[theme]()},
                  {/if}
                  {DOING[doing]()}
                </small>
              </li>
            {/each}
            {#if hall.online > named.length}
              <li class="people__person muted">
                {m.net_online_nameless({ count: hall.online - named.length })}
              </li>
            {/if}
          </ul>
        {/if}
        {#if hasHallExtras}
          <h3>{m.net_chat_hall()}</h3>
          <Chat
            lines={hallChat}
            me={hall.me ?? null}
            {ignored}
            ontoggleignore={toggleIgnore}
            onsend={sendChat}
            placeholder={m.net_chat_placeholder()}
          />
        {/if}
      {:else if linkState === 'connecting'}
        <p class="muted" role="status">{m.net_hall_connecting()}</p>
      {:else if linkState === 'retrying'}
        <p class="muted" role="status">{m.net_hall_retrying()}</p>
      {/if}
    {/if}
    {#if room}
      <h3>{m.net_players()}</h3>
      <div class="form">
        <label class="form__field">
          {m.menu_teams()}
          <select
            class="input"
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
        {#if hasRoomControls}
          <label class="form__field">
            {m.net_room_size()}
            <select
              class="input"
              name="netSize"
              disabled={!host}
              value={roomCap}
              onchange={({ currentTarget }) => {
                link?.say({ t: 'size', size: Number(currentTarget.value) });
              }}
            >
              {#each ROOM_SIZES as size (size)}
                <option value={size} disabled={size < room.seats.length}>{size}</option>
              {/each}
            </select>
          </label>
        {/if}
        {#if hasComputers(battle.gameType)}
          <label class="form__field">
            {m.menu_ai_difficulty()}
            <select
              class="input"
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
            <small class="form__note">{rankNote(battle.difficulty)}</small>
          </label>
        {/if}
      </div>
      {#each tables as table, i (i)}
        {#if i > 0}
          <span class="muted">{m.menu_versus()}</span>
        {/if}
        <ul class="seats">
          {#each table as { id, entrant } (id)}
            <li class={['seat', { 'seat--free': !entrant }]}>
              <i class="swatch" style:background={cssColour(id)}></i>
              {#if entrant}
                <div class="seat__who">
                  <b>
                    {#if !entrant.computer}
                      <span class="muted">{standing(id)}</span>
                    {/if}
                    {sideName(entrant)}
                    {#if !entrant.computer && readySet.has(id)}
                      <span class="seat__ready" title={m.net_ready()}>✓</span>
                    {/if}
                  </b>
                  <div class="seat__note">
                    <small class="muted">{rolesOf(entrant)}</small>
                    {#if !entrant.computer && room.pings?.[id] !== undefined}
                      {const ms = $derived(room.pings[id]!)}
                      <span class="ping ping--{pingBand(ms)}">{m.net_ping({ ms })}</span>
                    {/if}
                  </div>
                </div>
                {#if host && hasRoomControls && !entrant.computer && id !== room.you}
                  <span class="host-actions">
                    <button
                      type="button"
                      class="button host-actions__button"
                      title={m.net_make_host()}
                      aria-label={m.net_make_host_name({ name: sideName(entrant) })}
                      onclick={() => link?.say({ t: 'host', seat: id })}
                    >
                      ★
                    </button>
                    <button
                      type="button"
                      class="button host-actions__button"
                      title={m.net_kick()}
                      aria-label={m.net_kick_name({ name: sideName(entrant) })}
                      onclick={() => link?.say({ t: 'kick', seat: id })}
                    >
                      ×
                    </button>
                  </span>
                {/if}
              {:else if spectating}
                <span class="muted">{m.net_seat_free()}</span>
              {:else}
                <button
                  type="button"
                  class="button button--plain seat__take"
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
      {#if room.spectators?.length}
        <p class="muted">
          {m.net_spectators({ count: room.spectators.length })}
        </p>
        <ul class="spectators">
          {#each room.spectators as spec, i (spec.id ?? `nth ${i}`)}
            {const known = $derived(spec.name || m.net_chat_nameless())}
            <li class="spectators__person">
              {known}
              {#if host && spec.id !== undefined}
                <span class="host-actions">
                  <button
                    type="button"
                    class="button host-actions__button"
                    title={m.net_kick()}
                    aria-label={m.net_kick_name({ name: known })}
                    onclick={() => link?.say({ t: 'dismiss', spectator: spec.id! })}
                  >
                    ×
                  </button>
                </span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      <div class="actions">
        {#if spectating}
          <button
            type="button"
            class="button button--primary actions__main"
            disabled={room.seats.length >= roomCap}
            onclick={() => link?.say({ t: 'role', spectator: false, kit: kit() })}
          >
            {m.net_take_seat()}
          </button>
        {:else if host}
          <button
            type="button"
            class={['button', { 'button--primary actions__main': room.countdown === undefined }]}
            disabled={!ready && room.countdown === undefined}
            onclick={startOrCancel}
          >
            {room.countdown !== undefined
              ? m.net_cancel_start({ seconds: room.countdown })
              : m.menu_start()}
          </button>
        {:else if hasRoomControls}
          <button
            type="button"
            class={['button', { 'button--primary actions__main': !amReady }]}
            onclick={() => link?.say({ t: 'ready', ready: !amReady })}
          >
            {amReady ? m.net_unready() : m.net_ready()}
          </button>
          {#if room.watchable}
            <button
              type="button"
              class="button"
              onclick={() => link?.say({ t: 'role', spectator: true })}
            >
              {m.net_spectate()}
            </button>
          {/if}
        {/if}
        <button type="button" class="button" onclick={leaveRoom}>{m.net_leave_room()}</button>
      </div>
      {#if room.countdown !== undefined}
        <p class="countdown" role="status">{m.net_starting_in({ seconds: room.countdown })}</p>
      {/if}
      {#if spectating}
        <p class="muted">{m.net_you_spectator()}</p>
      {:else if host}
        {#if !ready}
          <p class="muted">
            {room.seats.length < MIN_ROOM_SIZE ? m.net_awaiting_player() : m.net_one_team()}
          </p>
        {:else if hasRoomControls && guests.length > 0}
          <p class="muted">
            {allReady
              ? m.net_all_ready()
              : m.net_ready_count({ ready: readyCount, total: guests.length })}
          </p>
        {/if}
      {:else}
        <p class="muted">{m.net_awaiting_host()}</p>
      {/if}
      {#if hasRoomControls}
        <h3>{m.net_chat_room()}</h3>
        <Chat
          lines={roomChat}
          me={hall?.me ?? null}
          {ignored}
          ontoggleignore={toggleIgnore}
          onsend={sendChat}
          placeholder={m.net_chat_placeholder()}
        />
      {/if}
    {/if}
  </div>
  <div class="columns__column">
    {#if room}
      <h3>{m.net_room()}</h3>
      <p class="room-code">{room.room}</p>
      {#if room.seats.length < roomCap}
        <p>{m.net_invite()}</p>
        <div class="input-row">
          <input
            class="input input-row__input"
            type="text"
            readonly
            value={invitation}
            aria-label={m.net_link()}
          />
          <button type="button" class="button" onclick={copy}>
            {copied ? m.net_copied() : m.net_copy()}
          </button>
        </div>
        {#if freeOnline.length > 0}
          <div class="invitees">
            <h4 class="invitees__title">{m.net_invite_online()}</h4>
            <ul class="invitees__list fading">
              {#each freeOnline as person (person.id ?? person.name)}
                <li class="invitees__person">
                  {#if person.standing}
                    <span class="muted">{person.standing}</span>
                  {/if}
                  <b class="invitees__name">{person.name}</b>
                  {#if person.theme}
                    <small class="muted">{FURY_LABELS[person.theme]()}</small>
                  {/if}
                  <button
                    type="button"
                    class="button invitees__button"
                    disabled={person.id === undefined || sentInvites.has(person.id)}
                    onclick={() => sendInvite(person.id)}
                  >
                    {person.id !== undefined && sentInvites.has(person.id)
                      ? m.net_invite_sent()
                      : m.net_invite_send()}
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}
      {/if}
      {#if host && room.shown !== undefined}
        {@render listing(room.shown, (now) => link?.say({ t: 'show', shown: now }))}
      {/if}
      {#if host && room.watchable !== undefined}
        <label class="check">
          <input
            class="check__box"
            type="checkbox"
            name="watchable"
            checked={room.watchable}
            onchange={({ currentTarget }) =>
              link?.say({ t: 'watchable', watchable: currentTarget.checked })}
          />
          {m.net_watchable()}
        </label>
      {/if}
      <h3>{m.menu_battle_options()}</h3>
      {#if host}
        <BattleOptions bind:options shared />
      {:else}
        <BattleOptions options={theirs} fixed shared />
      {/if}
    {:else}
      {#if incomingInvite}
        <section class="invite invite--framed invite--direct" role="status">
          <h3 class="invite__title">
            {m.net_invited_by({ name: incomingInvite.from || m.net_chat_nameless() })}
          </h3>
          <p class="muted">
            {m.net_room_players({ players: incomingInvite.players, seats: incomingInvite.seats })}
            {#if settingsMeta(incomingInvite.settings)}
              · {settingsMeta(incomingInvite.settings)}
            {/if}
          </p>
          <div class="actions">
            <button
              type="button"
              class="button button--primary actions__main"
              disabled={knocking}
              onclick={() => enter(incomingInvite!.room)}
            >
              {m.net_invite_accept()}
            </button>
            <button type="button" class="button" onclick={() => (incomingInvite = null)}>
              {m.net_invite_decline()}
            </button>
          </div>
        </section>
      {/if}
      {#if inviteBanner}
        {@render friendJoin(true)}
      {/if}
      {#if hall}
        <h3>{m.net_rooms()}</h3>
        {#if open.length}
          <ul class="rooms fading">
            {#each open as entry (entry.room)}
              {const meta = $derived(settingsMeta(entry.settings))}
              <li class="room">
                <i class="swatch room__colour" style:background={cssColour(entry.host.id)}></i>
                <b class="room__name">
                  <span class="muted">{standingOf(defs, entry.host)}</span>
                  {sideName(entry.host)}
                </b>
                <small class="room__note muted">
                  {FURY_LABELS[entry.host.theme]()},
                  {m.net_room_players({
                    players: entry.players,
                    seats: entry.seats ?? MAX_PLAYERS,
                  })}
                </small>
                {#if meta}
                  <small class="room__meta muted">{meta}</small>
                {/if}
                <span class="room__buttons">
                  <button
                    type="button"
                    class="button"
                    disabled={knocking}
                    aria-label={m.net_room_join({ name: sideName(entry.host) })}
                    onclick={() => enter(entry.room)}
                  >
                    {m.net_join()}
                  </button>
                  {#if entry.watchable && hasHallExtras}
                    <button
                      type="button"
                      class="button"
                      disabled={knocking}
                      onclick={() => spectate(entry.room)}
                    >
                      {m.net_watch()}
                    </button>
                  {/if}
                </span>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="muted">{m.net_rooms_none()}</p>
        {/if}
        {#if live.length}
          <h3>{m.net_live_battles()}</h3>
          <ul class="rooms fading">
            {#each live as active (active.room)}
              {const meta = $derived(settingsMeta(active.settings))}
              <li class="room room--live">
                <span class="room__players">
                  {#each active.players as fighter (fighter.id)}
                    <span class="room__player">
                      <i class="swatch swatch--small" style:background={cssColour(fighter.id)}></i>
                      <b class="room__name">{sideName(fighter)}</b>
                    </span>
                  {/each}
                </span>
                <small class="room__note muted">
                  {m.net_live_spectators({ count: active.spectators })}
                  {#if meta}
                    · {meta}
                  {/if}
                </small>
                <span class="room__buttons">
                  <button
                    type="button"
                    class="button"
                    disabled={knocking}
                    onclick={() => spectate(active.room)}
                  >
                    {m.net_watch()}
                  </button>
                </span>
              </li>
            {/each}
          </ul>
        {/if}
        {#if otherVersion > 0}
          <p class="muted">{m.net_rooms_other_version({ count: otherVersion })}</p>
        {/if}
      {/if}
      <h3>{m.net_new()}</h3>
      <p>{m.net_new_note()}</p>
      {#if hall}
        {@render listing(shown, (now) => (shown = now))}
      {/if}
      <button
        type="button"
        class="button button--primary"
        disabled={knocking}
        onclick={() => call({ t: 'open' })}
      >
        {m.net_open()}
      </button>
      {#if !inviteBanner}
        {@render friendJoin(false)}
      {/if}
    {/if}
    <p class="trouble" role="status">{knocking ? m.net_connecting() : trouble}</p>
  </div>
</div>
