<script lang="ts">
  import { FURY_LABELS } from '../game/options.js';
  import { cssColour } from '../render/owner-colours.js';
  import { m } from '../paraglide/messages.js';
  import type { LineUpProps } from './contracts.js';

  /** Who fights whom: each side in the colour it has on the map, the teams one after the other. */
  let { entrants }: LineUpProps = $props();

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
      <span class="muted">{m.menu_versus()}</span>
    {/if}
    <ul class="line-up__team">
      {#each group as { id, name, theme } (id)}
        <li class="line-up__side">
          <i class="swatch" style:background={cssColour(id)}></i>{name}
          <small class="muted">{FURY_LABELS[theme]()}</small>
        </li>
      {/each}
    </ul>
  {/each}
</div>
