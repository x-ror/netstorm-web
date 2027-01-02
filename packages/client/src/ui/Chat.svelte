<script lang="ts">
  import { untrack } from 'svelte';
  import { MAX_CHAT } from '@netstorm/net';
  import { COLOUR_NAMES, colourOf, cssColour } from '../render/owner-colours.js';
  import { m } from '../paraglide/messages.js';
  import type { ChatProps } from './contracts.js';

  let {
    lines,
    me,
    ignored,
    ontoggleignore,
    onsend,
    placeholder,
    focusOnMount = false,
    onclose,
  }: ChatProps = $props();

  let draft = $state('');
  let showIgnored = $state(false);
  let log: HTMLElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  const STICK_BOTTOM_PX = 40;

  $effect(() => {
    if (focusOnMount && input) {
      input.focus({ preventScroll: true });
    }
  });

  const visible = $derived(showIgnored ? lines : lines.filter((line) => !ignored.has(line.from)));
  const hiddenCount = $derived(
    lines.length - lines.filter((line) => !ignored.has(line.from)).length,
  );

  /** Whether the reader was at the last line before the new ones were drawn. */
  let atBottom = true;

  $effect.pre(() => {
    void visible;
    const drawn = untrack(() => log);

    if (drawn) {
      atBottom = drawn.scrollHeight - drawn.scrollTop - drawn.clientHeight < STICK_BOTTOM_PX;
    }
  });

  $effect(() => {
    void visible;

    if (log && atBottom) {
      log.scrollTop = log.scrollHeight;
    }
  });

  function senderOf(line: ChatProps['lines'][number]): string {
    if (line.name) {
      return line.name;
    }

    return line.seat !== undefined ? COLOUR_NAMES[colourOf(line.seat)]() : m.net_chat_nameless();
  }

  function submit(): void {
    const text = draft.trim();

    if (!text) {
      return;
    }

    onsend(text);
    draft = '';
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    } else if ((event.key === 'Escape' || event.key === 'F3') && onclose) {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    }
  }
</script>

<div class="chat">
  <ul class="chat__log" role="log" aria-live="polite" bind:this={log}>
    {#if visible.length === 0}
      <li class="chat__line muted">{m.net_chat_empty()}</li>
    {:else}
      {#each visible as line, i (i)}
        <li class={['chat__line', { 'chat__line--ignored': ignored.has(line.from) }]}>
          <span class="chat__message">
            {#if line.seat !== undefined}
              <i
                class="swatch swatch--small chat__colour"
                style:background={cssColour(line.seat)}
              ></i>
            {/if}
            <b>{senderOf(line)}:</b>
            {#if line.observer}
              <em class="chat__tag">{m.net_chat_observer_tag()}</em>
            {:else if line.allies}
              <em class="chat__tag">{m.net_chat_allies_tag()}</em>
            {/if}
            <span>{line.text}</span>
          </span>
          {#if me !== null && line.from !== me}
            <button
              type="button"
              class="button button--plain chat__ignore"
              title={ignored.has(line.from) ? m.net_chat_unignore() : m.net_chat_ignore()}
              aria-label={ignored.has(line.from)
                ? m.net_chat_unignore_name({ name: senderOf(line) })
                : m.net_chat_ignore_name({ name: senderOf(line) })}
              onclick={() => ontoggleignore(line.from)}
            >
              {ignored.has(line.from) ? '↺' : '×'}
            </button>
          {/if}
        </li>
      {/each}
    {/if}
  </ul>
  {#if hiddenCount > 0}
    <button
      type="button"
      class="button button--plain chat__toggle"
      onclick={() => (showIgnored = !showIgnored)}
    >
      {showIgnored ? m.net_chat_hide_ignored() : m.net_chat_show_ignored({ count: hiddenCount })}
    </button>
  {/if}
  <div class="input-row">
    <input
      class="input input-row__input"
      type="text"
      name="chat"
      maxlength={MAX_CHAT}
      autocomplete="off"
      {placeholder}
      aria-label={placeholder}
      bind:this={input}
      bind:value={draft}
      onkeydown={onKey}
    />
    <button type="button" class="button" disabled={!draft.trim()} onclick={submit}>
      {m.net_chat_send()}
    </button>
  </div>
</div>
