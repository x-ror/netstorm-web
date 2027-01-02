<script lang="ts">
  import type { IntroProps } from './contracts.js';
  import { m } from '../paraglide/messages.js';

  let { lang, muted, onclose }: IntroProps = $props();
  let failed = $state(false);
  let skip: HTMLButtonElement | undefined = $state();

  $effect(() => skip?.focus());

  function key(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onclose();
    }
  }
</script>

<svelte:window onkeydowncapture={key} />

<div class="intro" role="dialog" aria-label={m.menu_intro()}>
  {#if failed}
    <p>{m.intro_failed()}</p>
  {:else}
    <!-- The first tap of the menu lets it play with its sound. -->
    <video
      class="intro__video"
      src="movie/intro.mp4"
      autoplay
      playsinline
      controls
      {muted}
      onended={onclose}
      onerror={() => (failed = true)}
    >
      {#each ['uk', 'en'] as const as track (track)}
        <track
          kind="subtitles"
          srclang={track}
          label={track === 'uk' ? 'Українська' : 'English'}
          src="movie/intro.{track}.vtt"
          default={track === lang}
        />
      {/each}
    </video>
  {/if}
  <button type="button" class="button intro__skip" bind:this={skip} onclick={onclose}>
    {m.intro_skip()} <kbd>Esc</kbd>
  </button>
</div>
