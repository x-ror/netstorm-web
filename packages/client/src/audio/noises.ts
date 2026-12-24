/**
 * What a unit sounds like as its pictures move: the sounds the code of netstorm.game 10.82 has at
 * the frames of a gun, of an Altar's captive and of a Priest at his chant. A shot, a hit and an
 * order sound elsewhere.
 */
import {
  THUNDER_CANNON_FIRE,
  armNoises,
  TPS,
  type ArmNoise,
  type DeepReadonly,
  type Building,
  type Entity,
  type WorldView,
} from '@netstorm/sim';
import { chantBeams, struggleOf, type Struggle } from '../render/altar-frames.js';
import { launchSound } from '../render/animations.js';
import type { Gun } from '../render/gun-frames.js';

/** The five rattles of the chains, and the three voices of the captive in them (0x5fc8d8). */
const CHAINS = { first: 23, sounds: 5 } as const;
const VOICES = 3;
/** The frames of its charge a Thunder Cannon growls and roars on (FUN_0047ed40: the fifth before
 * the last, and the one before it). */
const GROWL = 3;
const ROAR = 7;
/** The ratchets of a Crossbow that turns, and the creaks of a Sun Cannon's barrel. */
export const RATCHETS = 9;

const ARM: Readonly<Record<ArmNoise, string>> = {
  sprung: 'sasprung',
  swing: 'sundiscthrowerwhoosh',
  back: 'sarachet',
};

/** One of `count` sounds that differ by the number after the name, from `first` on. */
export function oneOf(name: string, count: number, first = 1, random = Math.random): string {
  return `${name}${first + Math.floor(random() * count)}`;
}

/** The sounds of a building on this tick. The guns and the struggles are those its pictures are
 * drawn from. */
function buildingNoises(
  b: DeepReadonly<Building>,
  tick: number,
  world: WorldView,
  guns: ReadonlyMap<number, Gun>,
  struggles: Map<number, Struggle>,
): string[] {
  const gun = guns.get(b.id);

  switch (b.type) {
    case 'altar':
      // Each struggle rattles the chains and has him cry out (dais.cpp, FUN_00455fd0).
      return struggleOf(struggles, b, tick, world)?.start === tick
        ? [oneOf('chainrattle', CHAINS.sounds, CHAINS.first), oneOf('prieststrugglefade0', VOICES)]
        : [];
    case 'thundercannon': {
      const since = tick - (gun?.fired ?? tick);
      const frame = 1 + since / (THUNDER_CANNON_FIRE.frame * TPS);

      if (frame === GROWL) {
        return ['thundercannongrowl'];
      }

      return frame === ROAR ? ['thundercannonroar'] : [];
    }
    case 'sunarcher': {
      const spin = gun?.spin;
      const since = spin ? tick - spin.start : 0;
      return spin && since > 0 && since <= spin.end
        ? armNoises(spin.from, spin.bearing, (since - 1) / TPS, since / TPS).map((n) => ARM[n])
        : [];
    }
    default: {
      const launch = launchSound(b);
      return launch ? [launch] : [];
    }
  }
}

/** The sounds an entity makes on this tick, at the place where it is. */
export function noisesOf(
  entity: DeepReadonly<Entity>,
  tick: number,
  world: WorldView,
  guns: ReadonlyMap<number, Gun>,
  struggles: Map<number, Struggle>,
): string[] {
  if (entity.kind === 'priest') {
    return chantBeams(entity, world) ? ['beamover03'] : [];
  }

  return entity.kind === 'building' && entity.rising === 0
    ? buildingNoises(entity, tick, world, guns, struggles)
    : [];
}
