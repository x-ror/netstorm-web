/**
 * The sounds of the battle, played through Web Audio. Which sound a unit makes for what comes from
 * its .type file (scripts/sounds.py); a few events of the battle have a sound matched to them by
 * its name, which is ours. Each file is fetched and decoded once and played from memory. The same
 * sound is not started more often than every tenth of a second (ours), and nothing is heard when
 * muted. A sound made at a place is heard only from the screen, the louder the nearer the middle
 * of it, and comes from the side it is on; eight at once are heard at most (sound.cpp).
 */

import {
  CHANNELS,
  channelsOf,
  gainOf,
  type Channel,
  type VolumeKind,
  type Volumes,
} from './volumes.js';

/** data/sounds.json: each sound's file and volume, and the sounds of each unit type. */
export interface SoundIndex {
  files: Record<string, [path: string, volume: number]>;
  units: Record<string, Partial<Record<UnitSound, string>>>;
}

export type UnitSound = 'fire' | 'impact' | 'active' | 'pickup' | 'drop' | 'move' | 'built';

const MIN_GAP_MS = 100;
/** With this many sounds playing, one more made at a place is not heard (`maxSimulSounds`). */
const MAX_VOICES = 8;
/** A sound whose file comes later than this after it was asked for is not played: it would be heard
 * after what it belongs to. */
const LATE_MS = 250;
/** Decibels to a factor of ten in amplitude. */
const DECIBELS = 20;
/** How far a panner that keeps the power even turns from the middle to one side: an eighth of a
 * circle. */
const PANNER_TURN = Math.atan(1);
/**
 * The air of the Pyrosphere: a wind that never stops (`windNoise` of setup.cfg) and, ten seconds
 * into the battle and every two minutes from then on, one of three far-off sounds. The thunder
 * comes from everywhere, with a flash of the sky; the others from any side (FUN_00411000,
 * FUN_00411030).
 */
const WIND = 'distantwindquiet';
const THUNDER = 'thunderquietdistant';
const FAR_OFF = [THUNDER, 'eaglescream', 'whale'] as const;
const FAR_OFF_FIRST_MS = 10_000;
const FAR_OFF_EVERY_MS = 120_000;

/** Where something sounds, in the pixels the map is drawn in. */
export type Place = { x: number; y: number };

export interface Sounds {
  /** Play a sound by its name; an unknown name is silence. With a place, it is heard from there;
   * `from` is the side it comes from without one, as `side` gives it. */
  play(name: string | undefined, at?: Place, from?: number): void;
  /** Play a sound over and over until the function it gives is called. */
  loop(name: string, at?: Place): () => void;
  /** The camera may have moved: hear the sounds that loop from where they now are. */
  follow(): void;
  /** Play what a unit type sounds like when it does something. */
  unit(type: string, what: UnitSound, at?: Place): void;
  /** Start or stop the air of the place: a wind that loops, and far-off sounds now and then. */
  ambience(on: boolean): void;
  /** Told when a far-off thunder is heard, for the sky to flash with it; set by a match. */
  thundered: () => void;
  /** Play a track of the original's music (music/<name>.mp3), in place of the one playing; null
   * stops it. `ended` is told when the track has played to its end; a looping one never ends. */
  music(name: string | null, loop?: boolean, ended?: () => void): void;
  muted: boolean;
  /** How loud each kind of sound is, as the player has set it. */
  readonly volumes: Readonly<Volumes>;
  setVolume(kind: VolumeKind, volume: number): void;
  /** The sounds there are, and those of each unit type. */
  index: SoundIndex;
  /** How loud a sound made at a place is heard, 0 (not at all) to 1; a match sets it from its
   * camera. */
  heard: (at: Place) => number;
  /** Which side a sound made at a place comes from, -1 (left) to 1 (right); set like `heard`. */
  side: (at: Place) => number;
}

/** Map pixels beyond the edge of the screen a sound is still heard from (FUN_004fd8a0). */
const EARSHOT: Place = { x: 40, y: 30 };
/** Decibels lost at half a screen's width from the middle, growing with the square of the way
 * (FUN_004fd800: -1000 hundredths). */
const EDGE_LOSS = 10;
/** Decibels the ear on the far side loses at the edge of the screen, by the same square
 * (FUN_004fd6f0: 10000 hundredths): there it hears nothing. */
const FAR_EAR_LOSS = 100;

/** How loud a sound is heard from `off`, in map pixels from the middle of a screen that reaches
 * `half` of them each way: 0 off the screen. */
export function loudness(off: Place, half: Place): number {
  if (Math.abs(off.x) > half.x + EARSHOT.x || Math.abs(off.y) > half.y + EARSHOT.y) {
    return 0;
  }

  return 10 ** ((-EDGE_LOSS * (off.x ** 2 + off.y ** 2)) / half.x ** 2 / DECIBELS);
}

/** Which side a sound `dx` pixels right of the middle of a screen `half` pixels half-wide comes
 * from, -1 to 1: where a panner that keeps the power even gives the far ear its loss. */
export function sideOf(dx: number, half: number): number {
  const along = half > 0 ? Math.min(1, Math.abs(dx) / half) : 0;
  const far = 10 ** ((-FAR_EAR_LOSS * along ** 2) / DECIBELS);
  return Math.sign(dx) * (Math.atan2(1, far) / PANNER_TURN - 1);
}

/** What a sound on one side is turned down by, so that the near ear hears it as loud as from the
 * middle: a panner that keeps the power even would make it louder. */
export function evened(side: number): number {
  return Math.SQRT1_2 / Math.sin((Math.abs(side) + 1) * PANNER_TURN);
}

/** The name of the sound a unit type makes for something, if it has one. */
export function unitSound(index: SoundIndex, type: string, what: UnitSound): string | undefined {
  return index.units[type]?.[what];
}

export function createSounds(index: SoundIndex, initial: Volumes): Sounds {
  let muted = false;
  const volumes = { ...initial };
  const channelOf = channelsOf(index);
  /** What each kind of sound goes through on its way to the master. */
  const channels = new Map<Channel, GainNode>();
  const masterGain = () => (muted ? 0 : gainOf(volumes.master));
  let context: AudioContext | undefined;
  let master: GainNode | undefined;
  const buffers = new Map<string, Promise<AudioBuffer | undefined>>();
  const last = new Map<string, number>();
  let voices = 0;
  /** The sounds that play over and over at a place: they change as the camera moves. */
  const looping = new Set<() => void>();
  let wind: AudioBufferSourceNode | undefined;
  /** Which start of the ambience is the current one: a wind that loads after it was stopped, or
   * after it was started again, is not played. */
  let airs = 0;
  let farOff: ReturnType<typeof setTimeout> | undefined;
  let track: HTMLAudioElement | undefined;

  /** The audio of the page, made on first need. A browser keeps it silent until the player has
   * touched the page; the first press or key wakes it. Without Web Audio (tests), none. */
  const audio = (): AudioContext | undefined => {
    if (context || typeof AudioContext === 'undefined') {
      return context;
    }

    context = new AudioContext();
    master = context.createGain();
    master.gain.value = masterGain();
    master.connect(context.destination);

    for (const kind of CHANNELS) {
      const channel = context.createGain();
      channel.gain.value = gainOf(volumes[kind]);
      channel.connect(master);
      channels.set(kind, channel);
    }

    const wake = () => void context?.resume().catch(() => undefined);

    for (const kind of ['pointerdown', 'keydown'] as const) {
      window.addEventListener(kind, wake, { capture: true });
    }

    return context;
  };
  /** A sound's file, fetched and decoded once; undefined if there is none or it will not decode. */
  const load = (name: string): Promise<AudioBuffer | undefined> => {
    let found = buffers.get(name);

    if (!found) {
      const file = index.files[name];
      const ctx = audio();
      found =
        file && ctx
          ? fetch(file[0])
              .then((response) => response.arrayBuffer())
              .then((bytes) => ctx.decodeAudioData(bytes))
              .catch(() => undefined)
          : Promise.resolve(undefined);
      buffers.set(name, found);
    }

    return found;
  };
  // Which far-off sound comes and when is chance: it is only heard, never part of the battle.
  const later = (ms: number) => {
    farOff = setTimeout(() => {
      const name = FAR_OFF[Math.floor(Math.random() * FAR_OFF.length)]!;

      if (name === THUNDER) {
        sounds.play(name);
        sounds.thundered();
      } else {
        // What the far ear loses is as likely nothing as all of it.
        const loss = 2 * Math.random() - 1;
        sounds.play(name, undefined, sideOf(Math.sign(loss) * Math.sqrt(Math.abs(loss)), 1));
      }

      later(FAR_OFF_EVERY_MS);
    }, ms);
  };
  const sounds: Sounds = {
    get muted() {
      return muted;
    },
    set muted(value) {
      muted = value;

      if (master) {
        master.gain.value = masterGain();
      }
    },
    volumes,
    setVolume(kind, volume) {
      volumes[kind] = volume;
      const node = kind === 'master' ? master : channels.get(kind);

      if (node) {
        node.gain.value = kind === 'master' ? masterGain() : gainOf(volume);
      }
    },
    index,
    heard: () => 1,
    side: () => 0,
    thundered: () => {},
    play(name, at, from = 0) {
      const file = name === undefined ? undefined : index.files[name];
      const now = performance.now();

      // What is turned all the way down takes no voice from what is heard.
      if (!file || muted || volumes[channelOf(name!)] === 0) {
        return;
      }

      if (now - (last.get(name!) ?? -Infinity) < MIN_GAP_MS) {
        return;
      }

      // Where it sounds is taken now: the camera may have moved by the time the file is ready.
      const pan = at ? sounds.side(at) : from;
      const volume = file[1] * (at ? sounds.heard(at) : 1) * evened(pan);

      if (at && (volume === 0 || voices >= MAX_VOICES)) {
        return;
      }

      last.set(name!, now);
      voices++;

      void load(name!).then((buffer) => {
        const channel = channels.get(channelOf(name!));

        if (!buffer || !context || !channel || performance.now() - now > LATE_MS) {
          voices--;
          return;
        }

        const source = context.createBufferSource();
        source.buffer = buffer;
        const gain = context.createGain();
        gain.gain.value = volume;
        const panner = context.createStereoPanner();
        panner.pan.value = pan;
        source.connect(gain).connect(panner).connect(channel);
        source.addEventListener('ended', () => voices--);
        source.start();
      });
    },
    loop(name, at) {
      const file = index.files[name];
      let source: AudioBufferSourceNode | undefined;
      let stopped = false;

      if (!file) {
        return () => {};
      }

      let place = () => {};
      void load(name).then((buffer) => {
        const channel = channels.get(channelOf(name));

        if (stopped || !buffer || !context || !channel) {
          return;
        }

        source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const gain = context.createGain();
        const panner = context.createStereoPanner();
        place = () => {
          const pan = at ? sounds.side(at) : 0;
          gain.gain.value = file[1] * (at ? sounds.heard(at) : 1) * evened(pan);
          panner.pan.value = pan;
        };
        place();
        looping.add(place);
        source.connect(gain).connect(panner).connect(channel);
        source.start();
      });
      return () => {
        stopped = true;
        looping.delete(place);
        source?.stop();
      };
    },
    ambience(on) {
      // The wind starts anew when the sound is turned back on; the clock of the others goes on.
      if (!on) {
        clearTimeout(farOff);
        farOff = undefined;
      } else if (farOff === undefined) {
        later(FAR_OFF_FIRST_MS);
      }

      wind?.stop();
      wind = undefined;
      const air = ++airs;
      const file = index.files[WIND];

      if (!on || !file) {
        return;
      }

      // A match is about to be heard: every sound is fetched now, so none comes late in battle.
      for (const name of Object.keys(index.files)) {
        void load(name);
      }

      void load(WIND).then((buffer) => {
        const channel = channels.get('ambience');

        if (!buffer || !context || !channel || air !== airs) {
          return;
        }

        wind = context.createBufferSource();
        wind.buffer = buffer;
        wind.loop = true;
        const gain = context.createGain();
        gain.gain.value = file[1];
        wind.connect(gain).connect(channel);
        wind.start();
      });
    },
    follow() {
      for (const place of looping) {
        place();
      }
    },
    unit(type, what, at) {
      sounds.play(unitSound(index, type, what), at);
    },
    music(name, loop = false, ended) {
      track?.pause();
      track = undefined;
      const ctx = audio();
      const channel = channels.get('music');

      if (name === null || !ctx || !channel || typeof Audio === 'undefined') {
        return;
      }

      // A track is streamed, not decoded whole: it goes through the same switch as every sound.
      const playing = new Audio(`music/${name}.mp3`);
      playing.loop = loop;
      playing.addEventListener('ended', () => {
        if (track === playing) {
          ended?.();
        }
      });
      ctx.createMediaElementSource(playing).connect(channel);
      track = playing;
      // Until the player has touched the page the browser refuses to play; the first touch does.
      const start = () => {
        if (track === playing) {
          void playing.play().catch(() => undefined);
        }
      };
      void playing.play().catch(() => {
        window.addEventListener('pointerdown', start, { once: true, capture: true });
      });
    },
  };
  return sounds;
}
