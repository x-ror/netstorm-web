/**
 * How loud each kind of sound is. The kinds and the sliders are ours: the original turns its sounds
 * and its music only on and off (`sound`, `music` of setup.cfg). Remembered per browser.
 */
import type { SoundIndex } from './sound.js';

/** `effects` is the battle itself: shots, hits, Spells, bridges; `units` is what the transports and
 * the Priests say and do; `alerts` is what the player is told of. */
export const CHANNELS = ['music', 'effects', 'units', 'alerts', 'interface', 'ambience'] as const;
export type Channel = (typeof CHANNELS)[number];
/** What the player sets, `master` over all the others. */
export const VOLUME_KINDS = ['master', ...CHANNELS] as const;
export type VolumeKind = (typeof VOLUME_KINDS)[number];
/** Each from 0 (not heard) to 1 (as loud as the game's files are). */
export type Volumes = Record<VolumeKind, number>;

const STORAGE_KEY = 'netstorm.volumes';

const NAMED: Readonly<Record<Exclude<Channel, 'music' | 'effects'>, readonly string[]>> = {
  units: [
    'beamover03',
    'bulfhurt',
    'crabsteal',
    'forrain2',
    'forstorm2',
    'forsun2',
    'forthunder2',
    'forwind2',
    'priestfall',
  ],
  alerts: [
    'enemypriestcaptured',
    'islandunderattack',
    'newwarnmessage',
    'ourpriestcaptured',
    'ourpriestimmobile',
    'priestfree',
    'unitlost',
    'upgradecomplete',
  ],
  interface: ['button', 'droppiece', 'getpiece', 'rotatepiece', 'select', 'somethingcreated'],
  ambience: ['distantwindquiet', 'eaglescream', 'thunderquietdistant', 'whale'],
};
/** Sounds of a unit that differ by a number: the captive's chains and his voice. */
const NUMBERED = /^(chainrattle|prieststrugglefade)\d+$/;
/** What a transport or a Priest answers an order with. */
const ANSWERS = ['pickup', 'drop', 'move'] as const;

/** The kind of each sound there is; what nobody names is of the battle. */
export function channelsOf(index: SoundIndex): (name: string) => Channel {
  const kinds = new Map<string, Channel>();

  for (const sounds of Object.values(index.units)) {
    for (const what of ANSWERS) {
      const name = sounds[what];

      if (name) {
        kinds.set(name, 'units');
      }
    }
  }

  for (const [kind, names] of Object.entries(NAMED)) {
    names.forEach((name) => kinds.set(name, kind as Channel));
  }

  return (name) => kinds.get(name) ?? (NUMBERED.test(name) ? 'units' : 'effects');
}

/** The volumes in what was saved; what is missing or is no volume is at its loudest. */
export function volumesIn(saved: unknown): Volumes {
  const given = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  const read = (kind: VolumeKind) => {
    const value = given[kind];
    return typeof value === 'number' && value >= 0 && value <= 1 ? value : 1;
  };
  return Object.fromEntries(VOLUME_KINDS.map((kind) => [kind, read(kind)])) as Volumes;
}

export function loadVolumes(): Volumes {
  try {
    return volumesIn(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    // Private windows and blocked storage fall back to the defaults.
    return volumesIn(null);
  }
}

export function saveVolumes(volumes: Volumes): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(volumes));
  } catch {
    // Not remembering the choice is harmless.
  }
}

/** What a slider turns the sound down by. The ear hears loudness by its logarithm: the square makes
 * the middle of the slider about half as loud. */
export const gainOf = (volume: number): number => volume ** 2;
