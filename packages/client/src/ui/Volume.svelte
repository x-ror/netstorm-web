<script lang="ts">
  /** A slider for each kind of sound, heard at once as it moves. */
  import { untrack } from 'svelte';
  import { VOLUME_KINDS, type VolumeKind } from '../audio/volumes.js';
  import type { VolumeProps } from './contracts.js';
  import { m } from '../paraglide/messages.js';

  let { volumes, onvolume }: VolumeProps = $props();

  const PER_CENT = 100;
  const STEP = 5;
  const LABELS: Record<VolumeKind, () => string> = {
    master: m.volume_master,
    music: m.volume_music,
    effects: m.volume_effects,
    units: m.volume_units,
    alerts: m.volume_alerts,
    interface: m.volume_interface,
    ambience: m.volume_ambience,
  };
  let shown = $state(untrack(() => ({ ...volumes })));

  function set(kind: VolumeKind, value: number): void {
    shown[kind] = value / PER_CENT;
    onvolume(kind, shown[kind]);
  }
</script>

<div class="volumes">
  {#each VOLUME_KINDS as kind (kind)}
    <label class={['volumes__kind', { 'volumes__kind--master': kind === 'master' }]}>
      <span>{LABELS[kind]()}</span>
      <input
        class="volumes__slider"
        type="range"
        min="0"
        max={PER_CENT}
        step={STEP}
        value={Math.round(shown[kind] * PER_CENT)}
        oninput={(ev) => set(kind, ev.currentTarget.valueAsNumber)}
      />
      <output class="volumes__value">{Math.round(shown[kind] * PER_CENT)}%</output>
    </label>
  {/each}
</div>
