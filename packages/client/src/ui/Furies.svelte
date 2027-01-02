<script lang="ts">
  import { PLAYABLE_THEMES, type PlayableTheme } from '../game/options.js';
  import { unitName } from './messages.js';
  import { m } from '../paraglide/messages.js';
  import type { FuriesProps } from './contracts.js';
  import UnitIcon from './UnitIcon.svelte';

  let { name, defs, atlas, small = false, value = $bindable() }: FuriesProps = $props();

  /** Each Fury on its card: its name and the units it is known by. */
  const FURIES: Record<PlayableTheme, { name: () => string; units: string[] }> = {
    wind: { name: m.fury_wind, units: ['windarcher', 'windblocker', 'windflyer'] },
    rain: { name: m.fury_rain, units: ['raincannon', 'rainblocker', 'rainflyer'] },
    thunder: { name: m.fury_thunder, units: ['thundercannon', 'thunderarcher', 'thunderblocker'] },
  };
  const ICON = 64; // pixels of a Temple on a Fury's card
  const SMALL_ICON = 32;

  /** The units a Fury is known by, named in the player's language. */
  function noteOf(theme: PlayableTheme): string {
    return FURIES[theme].units.map((id) => unitName(id, defs.get(id)?.name ?? id)).join(', ');
  }
</script>

<div class="furies">
  {#each PLAYABLE_THEMES as id (id)}
    <label class={['fury', `theme--${id}`, { 'fury--small': small }]}>
      <input class="visually-hidden" type="radio" {name} value={id} bind:group={value} />
      <UnitIcon
        {atlas}
        type="{id}vortex"
        name={FURIES[id].name()}
        size={small ? SMALL_ICON : ICON}
      />
      <b class="fury__name">{FURIES[id].name()}</b>
      {#if !small}
        <small class="fury__note">{noteOf(id)}</small>
      {/if}
    </label>
  {/each}
</div>
