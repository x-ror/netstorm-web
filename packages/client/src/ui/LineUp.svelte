<script lang="ts">
  import { MAP_COLOURS, colourOf } from '../owner-colours.js';
  import { m } from '../paraglide/messages.js';
  import type { LineUpProps } from './contracts.js';

  /** Who fights whom: each side in the colour it has on the map, the teams one after the other. */
  let { entrants }: LineUpProps = $props();

  const FURIES = { wind: m.fury_wind, rain: m.fury_rain, thunder: m.fury_thunder };
  const HEX = 16;
  const HEX_DIGITS = 6;
  const css = (side: number) =>
    `#${MAP_COLOURS[colourOf(side)].toString(HEX).padStart(HEX_DIGITS, '0')}`;
  const teams = $derived([...new Set(entrants.map(({ team }) => team))].sort((a, b) => a - b));
  /** With everybody for himself there are as many teams as sides: one list tells it. */
  const groups = $derived(
    teams.length === entrants.length
      ? [entrants]
      : teams.map((team) => entrants.filter((entrant) => entrant.team === team)),
  );
</script>

<div class="line-up">
  {#each groups as group, i (i)}
    {#if i > 0}
      <span class="versus">{m.menu_versus()}</span>
    {/if}
    <ul>
      {#each group as { id, name, theme } (id)}
        <li><i style:background={css(id)}></i>{name} <small>{FURIES[theme]()}</small></li>
      {/each}
    </ul>
  {/each}
</div>
