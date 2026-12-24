import {
  ALTAR,
  GIFT_UPGRADE,
  ICE_TOWER,
  RUNES,
  sacrificing,
  TPS,
  type Building,
  type DeepReadonly,
  type Entity,
  type Event,
  type WorldView,
} from '@netstorm/sim';
import { project } from '../render/projection.js';
import { unitSound, type Place, type Sounds } from './sound.js';

const HALF_CELL = 0.5;
/** What the Priest calls at each rune (the table at 0x5fc89c). */
const RUNE_CALLS = ['forwind2', 'forsun2', 'forrain2', 'forthunder2', 'forstorm2'] as const;
/** The four Fury tracks of the battle music, in the order they follow each other. */
const FURY_TRACKS = ['wind22', 'rain22', 'thu22', 'sun22'] as const;
/** Seconds after the last rune that the Furies are heard (dais.cpp, FUN_004558e0). */
const UPGRADE_CRY = 1.5;
const SACRIFICE_CRY = 4;
const SACRIFICE_THUNDER = 2.8;
/** The Altar crackles on 12 of 100 steps of the 0.12 s of its Sacrifice (FUN_00455fd0), which is one
 * tick in ten. */
const CRACKLE_CHANCE = 0.1;
/** Seconds from the lightning that brings a Spell to its own sound (carrier.cpp, 0x42b91d). */
const SPELL_HEARD = 1.5;

export interface BattleSoundsOptions {
  world: WorldView;
  sounds: Sounds;
  /** The side whose ears the player hears with. */
  viewer: () => number;
  /** The cell of the map a unit was on when it last stood. */
  placeOf: (id: number) => Place | undefined;
  /** Whether the battle is over: its music goes on no longer. */
  over: () => boolean;
}

/** What is heard of a battle: its music and the sounds of its events. Spells and transports sound as
 * their .type files say; the rest are matched to the events by the names of the original's sound
 * files (ours). */
export class BattleSounds {
  private readonly world: WorldView;
  private readonly sounds: Sounds;
  /** Sounds due a while after what made them, by the tick they are due. */
  private readonly echoes: { tick: number; name: string | undefined }[] = [];

  constructor(private readonly options: BattleSoundsOptions) {
    this.world = options.world;
    this.sounds = options.sounds;
  }

  /**
   * The battle's music, as the original plays it (FUN_00480850, FUN_00480790 of netstorm.game): one
   * of the four Fury tracks to start with, at random, then round them in turn, Wind, Rain, Thunder,
   * Sun; when a track ends while the player's Altar is at a Sacrifice, sacrifice.mus.
   */
  startMusic(): void {
    this.playFury(Math.floor(Math.random() * FURY_TRACKS.length));
  }

  private playFury(at: number): void {
    const next = () => this.playFury((at + 1) % FURY_TRACKS.length);
    this.sounds.music(FURY_TRACKS[at]!, false, () => {
      if (this.options.over()) {
        return;
      }

      if (this.warding()) {
        this.sounds.music('sacrifice', false, next);
      } else {
        next();
      }
    });
  }

  /** A tick has gone by: sound what is due, and the Altars that burn. */
  tick(): void {
    for (let i = this.echoes.length - 1; i >= 0; i--) {
      if (this.echoes[i]!.tick <= this.world.tick) {
        this.sounds.play(this.echoes.splice(i, 1)[0]!.name);
      }
    }

    this.crackle();
  }

  hear(event: Event): void {
    const { sounds, world } = this;
    const { viewer } = this.options;
    const mine = event.who === viewer();
    /** A sound for the ears of the one whose event it is. */
    const own = (name: string) => sounds.play(mine ? name : undefined);

    switch (event.what) {
      case 'bridge':
        own('droppiece');
        break;
      case 'build':
        own('somethingcreated');
        break;
      // A Salvage crumbles the unit away with collapse.wav (Damageable.cpp).
      case 'salvaged':
        sounds.play('collapse', this.lastPlace(event.data.id));
        break;
      // "Upgrading!" (Factory.cpp): upgradeDone.wav where the Workshop stands, upgradeComplete.wav
      // to its owner.
      case 'upgrade': {
        const workshop = world.entities.get(event.data.workshop);
        const at = workshop?.kind === 'building' ? cellMiddle(workshop) : undefined;
        sounds.play('upgradedone', at);
        own('upgradecomplete');
        break;
      }

      // The Spell is heard by its owner alone, after the crack of the lightning.
      case 'spell':
        if (mine) {
          this.later(unitSound(sounds.index, event.data.spell, 'active'), SPELL_HEARD);
        }

        break;
      case 'cast':
        sounds.unit(event.data.spell, 'fire');
        break;
      case 'captured':
        sounds.play(mine ? 'enemypriestcaptured' : 'ourpriestcaptured');
        break;
      case 'draw wished':
        sounds.play(mine ? undefined : 'newwarnmessage');
        break;
      case 'alliance asked':
        sounds.play(event.data.to === viewer() ? 'newwarnmessage' : undefined);
        break;
      case 'priest down': {
        const priest = world.priestOf(event.who);
        sounds.play('priestfall', priest && cellMiddle(priest));
        own('ourpriestimmobile');
        break;
      }

      // Everybody hears a Crystal Crab rob a transport (FUN_004289f0).
      case 'stolen':
        sounds.play('crabsteal');
        break;
      case 'released':
        sounds.play('priestfree');
        break;
      case 'rune call':
        sounds.play(
          RUNE_CALLS[event.data.rune],
          cellMiddle(world.entities.get(event.data.priest)!),
        );
        break;
      case 'rune':
        if (event.data.runes === RUNES) {
          this.answerOfFuries(event.data.priest);
        }

        break;
      case 'bridge cracked':
        sounds.play('bridgecrack', cellMiddle(event.data));
        break;
      case 'bridge fell':
        sounds.play('bridgefall', cellMiddle(event.data));
        break;
      case 'islet fell':
        sounds.play('islandfall', cellMiddle(event.data));
        break;
      case 'dissolved':
        sounds.play('dissolve', this.lastPlace(event.data.id));
        sounds.play(mine && this.missed(event.data.type) ? 'unitlost' : undefined);
        break;
      case 'destroyed':
        sounds.play(event.data.type === ALTAR ? 'altarburncollapse' : undefined);
        sounds.play(
          mine && !event.data.melted && this.missed(event.data.type) ? 'unitlost' : undefined,
        );
        break;
      default:
        break;
    }
  }

  private lastPlace(id: number): Place | undefined {
    const cell = this.options.placeOf(id);
    return cell && cellMiddle(cell);
  }

  private later(name: string | undefined, seconds: number): void {
    this.echoes.push({ tick: this.world.tick + Math.round(seconds * TPS), name });
  }

  /** The Altar a Priest is chained on. */
  private altarOf(captive: DeepReadonly<Entity> | undefined): DeepReadonly<Building> | undefined {
    const altar =
      captive?.kind === 'priest' && captive.chainedAt !== null
        ? this.world.entities.get(captive.chainedAt)
        : undefined;
    return altar?.kind === 'building' ? altar : undefined;
  }

  /** Whether the player's Altar holds a captive with a rune warded (FUN_00454cb0). */
  private warding(): boolean {
    return [...this.world.entities.values()].some(
      (e) => e.kind === 'priest' && e.runes > 0 && this.altarOf(e)?.owner === this.options.viewer(),
    );
  }

  /** "itIsDone2.wav" as the last rune is warded, then the Furies' answer (dais.cpp, FUN_004558e0):
   * for an Upgrade priestSacrifice4.wav at 1.5 s, else priestSacrifice2.wav at 4 s, and
   * thunderCrack.wav at 2.8 s either way. */
  private answerOfFuries(captive: number): void {
    const upgrade = this.altarOf(this.world.entities.get(captive))?.gift === GIFT_UPGRADE;
    this.later(
      upgrade ? 'priestsacrifice4' : 'priestsacrifice2',
      upgrade ? UPGRADE_CRY : SACRIFICE_CRY,
    );
    this.later('thundercrack', SACRIFICE_THUNDER);
    this.sounds.play('itisdone2');
  }

  /** altarBurnCollapse.wav now and then from an Altar whose captive the Furies are taking. */
  private crackle(): void {
    for (const e of this.world.entities.values()) {
      const altar = this.altarOf(e);

      if (
        altar?.upgrading === 0
        && sacrificing(this.world, altar.id)
        && Math.random() < CRACKLE_CHANCE
      ) {
        this.sounds.play('altarburncollapse', cellMiddle(altar));
      }
    }
  }

  /** Whether its owner is told that a unit was lost: "unitLost.wav" sounds for those with a `group`
   * in their .type file, but for the Ice Tower (FUN_004df140). What he salvages he does not miss. */
  private missed(type: string): boolean {
    return this.world.def(type).group !== '' && type !== ICE_TOWER;
  }
}

/** The middle of a map cell, in the pixels the map is drawn in: where its sound is made. */
function cellMiddle(cell: Place): Place {
  const { sx, sy } = project(cell.x + HALF_CELL, cell.y + HALF_CELL);
  return { x: sx, y: sy };
}
