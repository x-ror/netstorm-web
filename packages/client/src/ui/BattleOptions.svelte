<script lang="ts">
  import {
    BRIDGE_SETS,
    BRIDGE_SLOTS,
    GENERATOR_RANGES,
    GEYSER_INTERVALS,
    GEYSER_PLACEMENTS,
    INJECTION_INTERVALS,
    INJECTION_VALUES,
    GEYSER_RESPAWNS,
    GEYSER_STOCKS,
    KILL_REWARDS,
    MAP_DENSITIES,
    MAP_MODES,
    MAP_SIZES,
    SPELL_OPTIONS,
    STARTING_GEYSERS,
    UNIT_RATES,
  } from '@netstorm/sim';
  import {
    BRIDGE_LABELS,
    GENERATOR_RANGE_LABELS,
    GEYSER_PLACEMENT_LABELS,
    MAP_DENSITY_LABELS,
    MAP_MODE_LABELS,
    MAP_MODE_NOTES,
    MAP_SIZE_LABELS,
    MAX_SEED,
    MAX_STORM,
    SPELL_LABELS,
    STARTING_GEYSER_LABELS,
    UNIT_RATE_LABELS,
  } from '../game/options.js';
  import { m } from '../paraglide/messages.js';
  import type { BattleOptionsProps } from './contracts.js';

  /** The options of a battle that is not a mission's: `fixed`, they are only to be looked at;
   * `shared`, it is fought by several people. */
  let { options = $bindable(), fixed = false, shared = false }: BattleOptionsProps = $props();

  const PER_CENT = 100;
  const MINUTE = 60;

  function lasting(seconds: number): string {
    return seconds < MINUTE
      ? m.menu_seconds({ seconds })
      : m.menu_minutes({ minutes: seconds / MINUTE });
  }
</script>

<fieldset class="menu-form" disabled={fixed}>
  <label>
    {m.menu_map_mode()}
    <select name="mapMode" bind:value={options.mapMode}>
      {#each MAP_MODES as id (id)}
        <option value={id}>
          {MAP_MODE_LABELS[id]()}
        </option>
      {/each}
    </select>
    <small>{MAP_MODE_NOTES[options.mapMode]()}</small>
  </label>
  <label>
    {m.menu_map_size()}
    <select name="mapSize" bind:value={options.mapSize}>
      {#each MAP_SIZES as size, i (size)}
        <option value={size}>
          {MAP_SIZE_LABELS[i]?.()}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_map_density()}
    <select
      name="mapDensity"
      bind:value={options.mapDensity}
      disabled={options.mapMode === 'single'}
    >
      {#each MAP_DENSITIES as id (id)}
        <option value={id}>
          {MAP_DENSITY_LABELS[id]()}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_generator_range()}
    <select name="generatorRange" bind:value={options.generatorRange}>
      {#each GENERATOR_RANGES as cells, i (cells)}
        <option value={cells}>
          {m.menu_range_option({ name: GENERATOR_RANGE_LABELS[i]?.() ?? '', cells })}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_spells()}
    <select name="spells" bind:value={options.spells}>
      {#each SPELL_OPTIONS as id (id)}
        <option value={id}>
          {SPELL_LABELS[id]()}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_geysers()}
    <select name="startGeysers" bind:value={options.startGeysers}>
      {#each STARTING_GEYSERS as share, i (share)}
        <option value={share}>
          {STARTING_GEYSER_LABELS[i]?.()}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_geyser_placement()}
    <select name="geyserPlacement" bind:value={options.geyserPlacement}>
      {#each GEYSER_PLACEMENTS as id (id)}
        <option value={id}>
          {GEYSER_PLACEMENT_LABELS[id]()}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_geyser_interval()}
    <select name="geyserInterval" bind:value={options.geyserInterval}>
      {#each GEYSER_INTERVALS as seconds (seconds)}
        <option value={seconds}>
          {seconds ? m.menu_geyser_interval_option({ seconds }) : m.menu_none()}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_geyser_respawn()}
    <select name="geyserRespawn" bind:value={options.geyserRespawn}>
      {#each GEYSER_RESPAWNS as share (share)}
        <option value={share}>
          {m.menu_geyser_respawn_option({ share: Math.round(share * PER_CENT) })}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_injections()}
    <select name="injections" bind:value={options.injections}>
      {#each INJECTION_INTERVALS as seconds (seconds)}
        <option value={seconds}>
          {seconds ? m.menu_injections_option({ time: lasting(seconds) }) : m.menu_none()}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_injection()}
    <select name="injection" bind:value={options.injection} disabled={options.injections === 0}>
      {#each INJECTION_VALUES as value (value)}
        <option {value}>
          {value}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_sending()}
    <select name="sending" bind:value={options.sending}>
      <option value="yes">{m.menu_sending_yes()}</option>
      <option value="no">{m.menu_sending_no()}</option>
    </select>
  </label>
  {#if shared}
    <label>
      {m.menu_alliances()}
      <select name="alliances" bind:value={options.alliances}>
        <option value="yes">{m.menu_sending_yes()}</option>
        <option value="no">{m.menu_sending_no()}</option>
      </select>
    </label>
    <label>
      {m.menu_breakable()}
      <select name="breakable" bind:value={options.breakable}>
        <option value="yes">{m.menu_sending_yes()}</option>
        <option value="no">{m.menu_sending_no()}</option>
      </select>
    </label>
  {/if}
  <label>
    {m.menu_bridges()}
    <select name="bridges" bind:value={options.bridges}>
      {#each BRIDGE_SETS as id (id)}
        <option value={id}>
          {BRIDGE_LABELS[id]()}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_bridge_slots()}
    <select name="slots" bind:value={options.slots}>
      {#each BRIDGE_SLOTS as slots (slots)}
        <option value={slots}>
          {slots}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_unit_rate()}
    <select name="unitRate" bind:value={options.unitRate}>
      {#each UNIT_RATES as seconds, i (seconds)}
        <option value={seconds}>
          {m.menu_unit_rate_option({ name: UNIT_RATE_LABELS[i]?.() ?? '', seconds })}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_kill_reward()}
    <select name="killReward" bind:value={options.killReward}>
      {#each KILL_REWARDS as share (share)}
        <option value={share}>
          {m.menu_kill_reward_option({ share })}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_geyser_stock()}
    <select name="geyserStock" bind:value={options.geyserStock}>
      {#each GEYSER_STOCKS as stock (stock)}
        <option value={stock}>
          {stock}
        </option>
      {/each}
    </select>
  </label>
  <label>
    {m.menu_storm()}
    <input
      name="storm"
      type="number"
      min="0"
      max={MAX_STORM}
      step="100"
      bind:value={options.storm}
    />
  </label>
  <label>
    {m.menu_seed()}
    <div class="seed-field">
      <input name="seed" type="number" min="0" max={MAX_SEED} bind:value={options.seed} />
      {#if !fixed}
        <button
          type="button"
          title={m.menu_seed_random()}
          aria-label={m.menu_seed_random()}
          onclick={() => (options.seed = Math.floor(Math.random() * MAX_SEED) + 1)}
        >
          ↻
        </button>
      {/if}
    </div>
  </label>
</fieldset>
