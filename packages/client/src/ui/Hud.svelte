<script lang="ts">
  import { untrack } from 'svelte';
  import type { ChatLine } from '@netstorm/net';
  import { LOG_LINES, type HudModel, type LogLine, type Page } from './hud-model.js';
  import type { Card } from './knowledge-model.js';
  import type { PactStep, SelectedAction } from './selected-model.js';
  import type { Level } from './counter.js';
  import type { Article } from '../game/unit-data.js';
  import type { HudProps } from './contracts.js';
  import Chat from './Chat.svelte';
  import Glyph from './Glyph.svelte';
  import Planks from './Planks.svelte';
  import UnitIcon from './UnitIcon.svelte';
  import Volume from './Volume.svelte';
  import { m } from '../paraglide/messages.js';

  let { atlas, encyclopedia, actions }: HudProps = $props();

  const CARD_ICON = 40; // pixels of a unit's picture on its production card
  const PORTRAIT = 48; // pixels of the selected unit's picture
  const MENU_ICON = 32; // pixels of the unit's picture at the head of its menu
  const PER_CENT = 100;
  const EDGE = 8; // pixels the menu keeps from the sides of the window
  const MAX_BATTLE_CHAT = 100;
  const CARD_TITLES: Record<Card['kind'], () => string> = {
    keys: m.hud_keys,
    sound: m.hud_sound,
    knowledge: m.menu_knowledge,
  };
  /** Actions that destroy what they act on: kept apart at the foot of the menu. */
  const DESTRUCTIVE: ReadonlySet<SelectedAction['kind']> = new Set(['salvage', 'meltdown']);

  // Each is replaced whole and never changed in place: no proxies for what is only read.
  let model: HudModel | null = $state.raw(null);
  let storm: { amount: number; level: Level; out: boolean } = $state.raw({
    amount: 0,
    level: 'plenty',
    out: false,
  });
  let log: LogLine[] = $state.raw([]);
  let page: Page | null = $state.raw(null);
  let card: Card | null = $state.raw(null);
  /** The encyclopedia's pages about the game as a whole. */
  const pages = $derived(
    Object.entries(encyclopedia).flatMap(([id, { title }]) => (title ? [{ id, name: title }] : [])),
  );

  /** The unit or the page of the Knowledge card whose article is read. */
  let reading: { id: string; name: string } | null = $state.raw(null);
  /** The menu of the selected unit, where it was opened; and whether it reads the unit's facts. */
  let menu: { x: number; y: number } | null = $state.raw(null);
  let about = $state(false);
  /** The menu has been pressed since it opened. */
  let menuPressed = false;
  /** Whether the sums of Storm Power to send are shown. */
  let sending = $state(false);
  let menuBox: HTMLElement | undefined = $state();
  let chatOpen = $state(false);
  let chatLines: ChatLine[] = $state([]);
  let chatUnread = $state(0);
  let chatIgnored: Set<number> = $state(new Set());
  let chatMe: number | null = $state(null);
  let chatAllies = $state(false);

  $effect(() => {
    if (!model?.hasAllies && chatAllies) {
      chatAllies = false;
    }
  });

  type Tab = 'bridges' | 'units' | 'unit';
  const TABS: readonly { id: Tab; label: () => string }[] = [
    { id: 'bridges', label: m.hud_bridges },
    { id: 'units', label: m.hud_production },
    { id: 'unit', label: m.hud_unit },
  ];
  /** On a phone the panel shows one of its cards at a time, or is folded to the names of them. */
  let tab: Tab = $state('bridges');
  let folded = $state(false);
  /** The card to go back to when nothing is selected any more. */
  let before: Tab = 'bridges';
  const selectedId = $derived(model?.selected?.id ?? null);

  // The unit picked is told of at once; a panel the player has folded stays so.
  $effect(() => {
    if (selectedId !== null) {
      tab = 'unit';
    } else if (untrack(() => tab) === 'unit') {
      tab = before;
    }
  });

  function openTab(id: Tab): void {
    folded = id === tab && !folded;
    tab = id;

    if (id !== 'unit') {
      before = id;
    }
  }

  /** Not every phone can: Safari on an iPhone keeps its bars. */
  const canFill = document.fullscreenEnabled;

  function fillScreen(): void {
    void (
      document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen()
    ).catch(() => {});
  }

  /** Bring the side watched into view where the names of all do not fit. */
  function intoView(button: HTMLElement): void {
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Look through the side after the one watched. */
  function nextSide(): void {
    const sides = model?.sides ?? [];
    const next = sides[(sides.findIndex(({ on }) => on) + 1) % sides.length];

    if (next) {
      actions.view(next.id);
    }
  }

  /** Draw the panels anew from the world as it is now. */
  export function update(next: HudModel): void {
    model = next;
  }

  /** Show an amount of Storm Power, on its way to the player's. */
  export function count(amount: number, level: Level, out: boolean): void {
    storm = { amount, level, out };
  }

  /** Put lines on top of the log, the newest first. */
  export function addLog(lines: LogLine[]): void {
    log = [...[...lines].reverse(), ...log].slice(0, LOG_LINES);
  }

  export function showPage(next: Page): void {
    closeCard();
    page = next;
  }

  export function hidePage(): void {
    page = null;
  }

  export function toggleCard(next: Card): void {
    reading = null;
    card = card?.kind === next.kind ? null : next;
  }

  function closeCard(): void {
    reading = null;
    card = null;
  }

  /** Escape leaves the article first, then the card. */
  function leaveCard(ev: KeyboardEvent): void {
    if (ev.key !== 'Escape') {
      return;
    }

    if (reading) {
      reading = null;
    } else {
      card = null;
    }
  }

  export function openContext(x: number, y: number): void {
    menu = { x, y };
    menuPressed = false;
    about = false;
    sending = false;
  }

  export function toggleChat(): void {
    chatOpen = !chatOpen;

    if (chatOpen) {
      chatUnread = 0;
    }
  }

  export function addChat(line: ChatLine, me: number | null): boolean {
    chatMe = me;
    const next = [...chatLines, line];

    if (next.length > MAX_BATTLE_CHAT) {
      next.shift();
    }

    chatLines = next;

    if (chatIgnored.has(line.from)) {
      return false;
    }

    if (!chatOpen && line.from !== me) {
      chatUnread++;
    }

    return true;
  }

  export function setChatHistory(lines: ChatLine[], me: number | null): void {
    chatMe = me;
    chatLines = lines.slice(-MAX_BATTLE_CHAT);
  }

  function toggleChatIgnore(id: number): void {
    const next = new Set(chatIgnored);

    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }

    chatIgnored = next;
  }

  function closeMenu(): void {
    menu = null;
  }

  function outside(ev: PointerEvent): void {
    if (!menuBox?.contains(ev.target as Node)) {
      closeMenu();
    }
  }

  // Inside the window once it is drawn, and again when the unit's facts and article open in it.
  $effect(() => {
    if (!menu || !menuBox) {
      return;
    }

    void about;
    void sending;
    const box = menuBox;
    box.style.left = `${Math.max(EDGE, Math.min(menu.x, innerWidth - box.offsetWidth - EDGE))}px`;
    box.style.top = `${Math.max(EDGE, Math.min(menu.y, innerHeight - box.offsetHeight - EDGE))}px`;
  });

  // Its first command under the keyboard.
  $effect(() => {
    if (menu) {
      menuBox?.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true });
    }
  });

  // A press anywhere else closes it; a right click on another unit opens that one's after.
  $effect(() => {
    if (!menu) {
      return;
    }

    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  });

  /** Keys inside the menu are its own: arrows walk it, Escape closes it. */
  function menuKey(ev: KeyboardEvent): void {
    ev.stopPropagation();
    const items = [...(menuBox?.querySelectorAll<HTMLElement>('[role=menuitem]:enabled') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key] ?? 0;

    if (ev.key === 'Escape') {
      closeMenu();
    } else if (step && items.length) {
      ev.preventDefault();
      items[(at + step + items.length) % items.length]?.focus();
    }
  }

  /** The finger whose long press opened the menu comes up over it: that chooses nothing. */
  function onlyPressed(ev: MouseEvent): void {
    if (ev.detail > 0 && !menuPressed) {
      ev.stopPropagation();
      ev.preventDefault();
    }
  }

  function choose(action: SelectedAction): void {
    closeMenu();
    act(action);
  }

  const PACT_LABELS: Record<PactStep, () => string> = {
    ask: m.ctx_alliance_ask,
    asked: m.ctx_alliance_asked,
    agree: m.ctx_alliance_agree,
    break: m.ctx_alliance_break,
  };

  function treat({ to, step }: { to: number; step: PactStep }): void {
    closeMenu();
    actions.alliance(to, step !== 'break');
  }

  function give(to: number, amount: number): void {
    closeMenu();
    actions.sendStorm(to, amount);
  }

  function act(action: SelectedAction): void {
    switch (action.kind) {
      case 'cast':
        return actions.castSelected();
      case 'gift':
        return actions.giftSelected(action.gift);
      case 'pray':
        return actions.pray(action.spell);
      case 'build':
        return actions.setTool({ kind: 'build', type: action.type });
      case 'drop':
        return actions.dropSelected();
      case 'altar':
        return actions.deliverSelected();
      case 'salvage':
        return actions.salvageSelected();
      case 'meltdown':
        return actions.meltdownSelected();
      case 'produce':
        return actions.produceSelected(action.type);
      case 'upgrade':
        return actions.upgradeSelected();
      case 'locked': // only told of
    }
  }
</script>

{#if model}
  <header class={['topbar', { 'topbar--watching': model.watching }]}>
    <span class="stat" title={m.hud_storm()}>
      <Glyph name="storm" /><span class="topbar__label">{m.hud_storm()}</span
      ><b
        data-testid="storm"
        class={[
          'stat__value stat__value--storm',
          {
            'stat__value--low': storm.level === 'low',
            'stat__value--bad': storm.level === 'very low',
            'stat__value--out': storm.out,
          },
        ]}
        >{storm.amount}</b
      >
    </span>
    <span class="stat" title={m.hud_energy()}>
      <Glyph name="energy" /><span class="topbar__label">{m.hud_energy_label()}</span
      ><b class="stat__value">{model.energy.own}</b
      ><small class="stat__total">/ {model.energy.total}</small>
      <span
        class="meter"
        style:--share="{model.energy.total
          ? Math.round((model.energy.own / model.energy.total) * PER_CENT)
          : 0}%"
      ></span>
    </span>
    <span class="stat stat--clock" title={m.hud_clock()}
      ><Glyph name="clock" /><span class="topbar__label"
        >{m.hud_clock_label()}</span
      >{model.clock}</span
    >
    {#if model.watching}
      <span class="sides" role="group" aria-label={m.hud_watching()}>
        <span class="topbar__label sides__label">{m.hud_watching()}</span>
        {#each model.sides as side (side.id)}
          <button
            class={['button', 'sides__button', { 'button--on': side.on }]}
            aria-pressed={side.on}
            title="{side.name} (Tab)"
            onclick={() => actions.view(side.id)}
            {@attach side.on && intoView}
          >
            {side.name}
          </button>
        {/each}
      </span>
      <!-- On a narrow screen: the side watched alone, and a tap goes on to the next. -->
      <button class="button next-side" title="{m.hud_watching()} (Tab)" onclick={nextSide}>
        {#each model.sides.filter(({ on }) => on) as side (side.id)}
          <span class="next-side__name">{side.name}</span><b class="next-side__number">{side.id}</b>
        {/each}
      </button>
    {/if}
    {#if model.aiLog}
      <button class="button topbar__ai-log" title={m.hud_ai_log_hint()} onclick={actions.copyAiLog}>
        {m.hud_ai_log()}
      </button>
    {/if}
    <span class="topbar__spacer"></span>
    <button
      class="button button--icon"
      aria-label={m.hud_find_priest()}
      title="{m.hud_find_priest()} (P)"
      disabled={!model.hasPriest}
      onclick={actions.findPriest}
    >
      <Glyph name="priest" />
    </button>
    {#if model.online && model.canChat}
      <button
        class={['button', 'button--icon', 'topbar__chat', { 'button--on': chatOpen }]}
        aria-label={m.hud_chat()}
        title="{m.hud_chat()} (F3)"
        onclick={actions.toggleChat}
      >
        <Glyph name="chat" />
        {#if chatUnread > 0}
          <span class="topbar__unread">{chatUnread}</span>
        {/if}
      </button>
    {/if}
    {#if !model.online}
      <button
        class={['button', 'button--icon', { 'button--on': model.paused }]}
        aria-label={model.paused ? m.hud_resume() : m.hud_pause()}
        title="{model.paused ? m.hud_resume() : m.hud_pause()} (Space)"
        onclick={actions.togglePause}
      >
        <Glyph name={model.paused ? 'play' : 'pause'} />
      </button>
    {/if}
    <button
      class="button button--icon"
      aria-label={m.hud_sound()}
      title={m.hud_sound()}
      onclick={actions.soundCard}
    >
      <Glyph name={model.muted ? 'muted' : 'sound'} />
    </button>
    {#if canFill}
      <button
        class="button button--icon topbar__fullscreen"
        aria-label={m.hud_fullscreen()}
        title={m.hud_fullscreen()}
        onclick={fillScreen}
      >
        <Glyph name="fullscreen" />
      </button>
    {/if}
    <button
      class="button button--icon topbar__keys"
      aria-label={m.hud_keys()}
      title="{m.hud_keys()} (F1)"
      onclick={actions.keys}
    >
      ?
    </button>
    <button
      class="button button--icon"
      aria-label={m.hud_menu()}
      title={m.hud_menu()}
      onclick={actions.exit}
    >
      <Glyph name="menu" />
    </button>
  </header>

  <aside
    class={[
      'panel',
      `panel--${tab}`,
      { 'panel--folded': folded, 'panel--holding': model.inFingers },
    ]}
  >
    <div class="panel__tabs" role="group" aria-label={m.hud_panels()}>
      {#each TABS as { id, label } (id)}
        <button
          class={['panel__tab', { 'panel__tab--open': id === tab && !folded }]}
          aria-expanded={id === tab && !folded}
          onclick={() => openTab(id)}
        >
          {label()}
        </button>
      {/each}
    </div>
    <section class="panel__card panel__card--bridges">
      <h3 class="panel__title" title={m.hud_bridges_hint()}>
        {m.hud_bridges()}
        <span class="panel__keys"
          ><kbd>1</kbd>–<kbd>{model.bridgeSlots}</kbd> <kbd>R</kbd>
          {m.hud_rotate()}</span
        >
      </h3>
      <div class="hand">
        {#each model.slots as slot (slot.index)}
          {#if slot.piece}
            <button
              class={[
                'button',
                'piece',
                { 'button--on': slot.active, 'piece--cracked': slot.cracked },
              ]}
              title={slot.title}
              disabled={model.watching}
              onclick={() => actions.setTool({ kind: 'piece', hand: slot.index })}
            >
              <kbd class="piece__key">{slot.index + 1}</kbd><Planks piece={slot.piece} />
            </button>
          {:else}
            <span class="piece piece--empty"><kbd class="piece__key">{slot.index + 1}</kbd></span>
          {/if}
        {/each}
        {#if !model.hasTemple}
          <p class="panel__note muted">{m.hud_no_temple()}</p>
        {/if}
      </div>
    </section>

    <section class="panel__card panel__card--units">
      <h3 class="panel__title">
        {m.hud_production()} <span class="panel__keys"><kbd>R</kbd> {m.hud_facing()}</span>
      </h3>
      <div class="units fading">
        {#each model.units as card (card.id)}
          <button
            class={[
              'button',
              'unit',
              card.theme && `theme--${card.theme}`,
              { 'button--on': card.active, 'unit--poor': card.poor },
            ]}
            aria-label={card.name}
            title={card.title}
            disabled={model.watching}
            onclick={() => actions.setTool({ kind: 'build', type: card.id })}
          >
            {#if !card.energy.length}
              <span class="unit__mark"></span>
            {/if}
            <UnitIcon {atlas} type={card.id} name={card.name} size={CARD_ICON} />
            <span class="unit__name">{card.name}{card.facing ? ` · ${card.facing}` : ''}</span>
            <span class={['unit__cost', { 'unit__cost--short': card.short }]}>{card.cost}</span>
            <span class="unit__needs" title={m.hud_energy()}>
              {#each card.energy as fury, i (i)}
                <i class="unit__need theme--{fury}"></i>
              {/each}
            </span>
            {#if card.cooling}
              <span
                class="unit__cooling"
                style:--left="{Math.round(card.cooling.left * PER_CENT)}%"
              ></span>
              <span class="unit__stamp unit__stamp--cooling"
                >{m.hud_stamp_cooling({ seconds: card.cooling.seconds })}</span
              >
            {:else if card.short}
              <span class="unit__stamp">{m.hud_short()}</span>
            {/if}
          </button>
        {/each}
        {#if !model.hasWorkshop}
          <p class="panel__note muted">{model.noUnits}</p>
        {/if}
      </div>
      <div class="panel__tools">
        <button
          class={['button', { 'button--on': model.tool === 'select' }]}
          onclick={() => actions.setTool({ kind: 'select' })}
        >
          {m.hud_select()} <kbd>Esc</kbd>
        </button>
        <button
          class={['button', { 'button--on': model.tool === 'salvage' }]}
          disabled={model.watching}
          onclick={() => actions.setTool({ kind: 'salvage' })}
        >
          {m.hud_salvage()}
        </button>
        <button class="button panel__knowledge" onclick={actions.knowledge}>
          {m.menu_knowledge()}
        </button>
      </div>
    </section>

    <section class="panel__card panel__card--unit info">
      {#if model.selected}
        {const chosen = $derived(model.selected)}
        <div class={['info__who', chosen.theme && `theme--${chosen.theme}`]}>
          <span class={['station', { 'station--enemy': chosen.owner?.side === 'enemy' }]}>
            <UnitIcon {atlas} type={chosen.type} name={chosen.name} size={PORTRAIT} />
          </span>
          <div>
            <b class="info__name">{chosen.name}</b>
            {#if chosen.owner}
              <span class={['owner', { 'owner--enemy': chosen.owner.side === 'enemy' }]}
                >{chosen.owner.name}</span
              >
            {/if}
          </div>
        </div>
        {#if chosen.hp}
          <div
            class="hp hp--{chosen.hp.band}"
            style:--hp="{Math.round(chosen.hp.share * PER_CENT)}%"
          >
            <span class="hp__value">{chosen.hp.value} / {chosen.hp.max}</span>
          </div>
        {/if}
        {#each chosen.facts as fact, i (i)}
          <div class={['info__fact', { muted: fact.muted }]}>{fact.text}</div>
        {/each}
        {#if chosen.actions.length}
          <div class="info__actions">
            {#each chosen.actions as action, i (i)}
              <button
                class={[
                  'button info__action',
                  { 'info__action--locked': action.kind === 'locked' },
                ]}
                disabled={action.kind === 'locked'}
                onclick={() => act(action)}
              >
                {action.label}
                {#if 'why' in action}
                  <span class="info__why">{action.why}</span>
                {/if}
                {#if 'cost' in action}
                  <small class="info__cost">{action.cost}</small>
                {/if}
                {#if 'key' in action}
                  <kbd>{action.key}</kbd>
                {/if}
              </button>
            {/each}
          </div>
        {/if}
      {:else}
        <p class="info__hint">{model.hint}</p>
      {/if}
    </section>
  </aside>
{/if}

{#if log.length}
  <div class="sheet log" aria-live="polite">
    {#each log as line (line.id)}
      <div class="log__line log__line--{line.tone}">
        <time class="log__time">{line.time}</time> {line.text}
      </div>
    {/each}
  </div>
{/if}

{#if model?.holdup}
  <p class="holdup" role="status">{model.holdup}</p>
{/if}

{#if chatOpen && model?.online && model?.canChat}
  <section class="sheet battle-chat" aria-label={m.net_chat_battle()}>
    <header class="battle-chat__bar">
      <b class="battle-chat__title">{m.net_chat_battle()}</b>
      {#if model.watching}
        <small class="muted">{m.net_chat_observers_only()}</small>
      {:else if model.hasAllies}
        <div class="segmented segmented--small battle-chat__scope">
          <label class="segmented__option">
            <input
              class="visually-hidden"
              type="radio"
              name="chatScope"
              value={false}
              bind:group={chatAllies}
            />
            <span>{m.net_chat_all()}</span>
          </label>
          <label class="segmented__option">
            <input
              class="visually-hidden"
              type="radio"
              name="chatScope"
              value={true}
              bind:group={chatAllies}
            />
            <span>{m.net_chat_allies()}</span>
          </label>
        </div>
      {/if}
      <button
        type="button"
        class="button battle-chat__close"
        aria-label={m.hud_close()}
        onclick={() => (chatOpen = false)}
      >
        ×
      </button>
    </header>
    <Chat
      lines={chatLines}
      me={chatMe}
      ignored={chatIgnored}
      ontoggleignore={toggleChatIgnore}
      onsend={(text) => actions.sendChat(text, chatAllies && model!.hasAllies)}
      placeholder={m.net_chat_placeholder()}
      focusOnMount={!model.inFingers}
      onclose={() => (chatOpen = false)}
    />
  </section>
{/if}

{#if model?.inFingers}
  <div class="fingers" role="toolbar" aria-label={m.fingers()}>
    {#if model.inFingers.turns}
      <button class="button fingers__button" onclick={actions.turn}>{m.fingers_turn()}</button>
    {/if}
    <button class="button button--primary fingers__button" onclick={actions.lay}>
      {m.fingers_lay()}
    </button>
    <button class="button fingers__button" onclick={actions.cancel}>{m.fingers_cancel()}</button>
  </div>
{/if}

{#if menu && model?.selected}
  {const chosen = $derived(model.selected)}
  {const plain = $derived(chosen.actions.filter((action) => !DESTRUCTIVE.has(action.kind)))}
  {const article = $derived(encyclopedia[chosen.about.toLowerCase()])}
  {const harsh = $derived(chosen.actions.filter((action) => DESTRUCTIVE.has(action.kind)))}
  <div
    class={[
      'sheet',
      'context',
      chosen.theme && `theme--${chosen.theme}`,
      { 'context--reading': about && article },
    ]}
    role="menu"
    tabindex="-1"
    aria-label={m.ctx_menu({ name: chosen.name })}
    bind:this={menuBox}
    onkeydown={menuKey}
    oncontextmenu={(ev) => ev.preventDefault()}
    onpointerdown={() => (menuPressed = true)}
    onclickcapture={onlyPressed}
  >
    <div class="context__head">
      <span class={['station', { 'station--enemy': chosen.owner?.side === 'enemy' }]}>
        <UnitIcon {atlas} type={chosen.type} name={chosen.name} size={MENU_ICON} />
      </span>
      <div>
        <b class="context__name">{chosen.name}</b>
        {#if chosen.owner}
          <span class={['owner', { 'owner--enemy': chosen.owner.side === 'enemy' }]}
            >{chosen.owner.name}</span
          >
        {/if}
      </div>
      {#if chosen.hp}
        <span class="context__hp"
          >{chosen.hp.value}<small class="context__hp-max">/{chosen.hp.max}</small></span
        >
      {/if}
    </div>
    {#each plain as action, i (i)}
      <button
        class={['context__item', { 'context__item--locked': action.kind === 'locked' }]}
        role="menuitem"
        disabled={action.kind === 'locked'}
        onclick={() => choose(action)}
      >
        <span>
          {action.label}
          {#if 'why' in action}
            <span class="context__why">{action.why}</span>
          {/if}
        </span>
        {#if 'cost' in action}
          <span class="context__cost">{action.cost}</span>
        {/if}
      </button>
    {/each}
    {#if chosen.pact}
      {const pact = $derived(chosen.pact)}
      <button
        class="context__item"
        role="menuitem"
        disabled={pact.step === 'asked'}
        onclick={() => treat(pact)}
      >
        <span>{PACT_LABELS[pact.step]()}</span>
      </button>
    {/if}
    {#if chosen.send}
      {const send = $derived(chosen.send)}
      <button
        class="context__item"
        role="menuitem"
        aria-expanded={sending}
        onclick={() => (sending = !sending)}
      >
        <span>{m.ctx_send()}</span>
      </button>
      {#if sending}
        <div
          class="context__sums"
          role="group"
          aria-label={m.ctx_send_to({ name: chosen.owner?.name ?? '' })}
        >
          {#each send.amounts as { amount, short } (amount)}
            <button
              class="context__item context__item--sum"
              role="menuitem"
              disabled={short}
              onclick={() => give(send.to, amount)}
            >
              {amount}
            </button>
          {/each}
          <button
            class="context__item context__item--sum"
            role="menuitem"
            disabled={send.all < 1}
            onclick={() => give(send.to, send.all)}
          >
            {m.ctx_send_all()}
          </button>
        </div>
      {/if}
    {/if}
    <button
      class="context__item"
      role="menuitem"
      aria-expanded={about}
      onclick={() => (about = !about)}
    >
      <span>{m.ctx_about()}</span>
    </button>
    {#if about}
      <div class="context__about" tabindex="-1">
        {#each chosen.facts as fact, i (i)}
          <p class={{ muted: fact.muted }}>{fact.text}</p>
        {/each}
        {#if article}
          {@render told(article)}
        {/if}
      </div>
    {/if}
    {#if harsh.length}
      <div class="context__harsh">
        {#each harsh as action, i (i)}
          <button
            class="context__item context__item--danger"
            role="menuitem"
            onclick={() => choose(action)}
          >
            <span>{action.label}</span>
            {#if 'key' in action}
              <kbd>{action.key}</kbd>
            {/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
{/if}

{#if model?.gift}
  {const gift = $derived(model.gift)}
  <div class="overlay">
    <div class="sheet dialog" role="dialog" aria-label={gift.text}>
      <p class="gift__text">
        {gift.text} <span class="muted">{m.gift_closes({ seconds: gift.seconds })}</span>
      </p>
      <div class="gift__furies">
        {#each gift.furies as fury (fury.name)}
          <div>
            <h3 class="gift__fury">{fury.name}</h3>
            {#each fury.units as unit (unit.id)}
              <button
                class={['button', 'gift__unit', { 'button--chosen': gift.chosen === unit.id }]}
                disabled={unit.known}
                onclick={() => actions.gift(unit.id)}
              >
                <UnitIcon {atlas} type={unit.id} name={unit.name} size={CARD_ICON} />
                <span>{unit.name}</span>
              </button>
            {/each}
          </div>
        {/each}
      </div>
      <div>
        <button
          class={[
            'button',
            'dialog__button',
            { 'button--chosen': gift.chosen === gift.upgrade.gift },
          ]}
          disabled={!gift.upgrade.open}
          onclick={() => actions.gift(gift.upgrade.gift)}
        >
          {gift.upgrade.label}
        </button>
        <button
          class={['button', 'dialog__button', { 'button--primary': gift.chosen === 'storm' }]}
          onclick={() => actions.gift('storm')}
        >
          {gift.storm}
        </button>
      </div>
    </div>
  </div>
{/if}

<svelte:window onkeydown={leaveCard} />

{#snippet told(article: Article)}
  {#if article.quote}
    <blockquote class="quote">
      <p class="quote__text">{article.quote}</p>
      {#if article.by}
        <footer class="quote__author">{article.by}</footer>
      {/if}
    </blockquote>
  {/if}
  {#each article.text as part, i (i)}
    {#if typeof part === 'string'}
      <p class="article__text">{part}</p>
    {:else}
      <h3 class="article__heading">{part.head}</h3>
    {/if}
  {/each}
{/snippet}

{#if card}
  <div class="overlay">
    <div
      class={['sheet', 'dialog', { 'dialog--narrow': card.kind === 'sound' }]}
      role="dialog"
      aria-label={CARD_TITLES[card.kind]()}
    >
      {#if card.kind === 'keys'}
        <h2 class="dialog__title">{m.hud_keys()}</h2>
        <dl class="keys">
          {#each card.rows as row (row.keys)}
            <dt class="keys__key"><kbd>{row.keys}</kbd></dt>
            <dd>{row.what}</dd>
          {/each}
        </dl>
      {:else if card.kind === 'sound'}
        <h2 class="dialog__title">{m.hud_sound()}</h2>
        <button
          class="button dialog__button"
          aria-pressed={model?.muted}
          onclick={actions.toggleSound}
        >
          {model?.muted ? m.hud_sound_on() : m.hud_sound_off()} <kbd>M</kbd>
        </button>
        <Volume volumes={card.volumes} onvolume={actions.setVolume} />
      {:else if reading}
        <h2 class="dialog__title">
          {#if !encyclopedia[reading.id]?.title}
            <UnitIcon {atlas} type={reading.id} name={reading.name} size={PORTRAIT} />
          {/if}
          {reading.name}
        </h2>
        <div class="article" tabindex="-1">
          {@render told(encyclopedia[reading.id]!)}
        </div>
      {:else}
        <h2 class="dialog__title">{m.menu_knowledge()}</h2>
        {#each card.rows as row (row.fury)}
          <div class="known">
            <b class="known__fury">{row.name}</b>
            {#each row.units as unit (unit.id)}
              <button
                class={['button', 'known__unit', { 'known__unit--unknown': !unit.known }]}
                disabled={!encyclopedia[unit.id]}
                onclick={() => (reading = unit)}
              >
                <UnitIcon {atlas} type={unit.id} name={unit.name} size={CARD_ICON} />
                <small class="known__name">{unit.name}</small>
              </button>
            {/each}
          </div>
        {/each}
        <h3 class="handbook__title">{m.hud_how_to_play()}</h3>
        <div class="handbook">
          {#each pages as { id, name } (id)}
            <button class="button handbook__page" onclick={() => (reading = { id, name })}>
              {name}
            </button>
          {/each}
        </div>
      {/if}
      {#if reading}
        <button class="button button--primary dialog__button" onclick={() => (reading = null)}>
          ← {m.menu_back()}
        </button>
      {/if}
      <button
        class={['button', 'dialog__button', { 'button--primary': !reading }]}
        onclick={closeCard}
      >
        {m.page_continue()}
      </button>
    </div>
  </div>
{/if}

{#if page && !card}
  <div class="overlay">
    <div class="sheet dialog">
      {#if page.title}
        <h2 class="dialog__title">{page.title}</h2>
      {/if}
      <pre class="dialog__text">{page.text}</pre>
      {#each page.buttons as label, i (i)}
        <button
          class={['button', 'dialog__button', { 'button--primary': i === 0 }]}
          onclick={() => actions.page(i)}
        >
          {label}
        </button>
      {/each}
    </div>
  </div>
{/if}
