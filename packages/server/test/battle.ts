import { readFileSync } from 'node:fs';
import {
  aiMove,
  createAiMemory,
  createMission,
  generateMap,
  loadDefs,
  MULTIPLAYER_TECH,
  TPS,
  type Command,
  type World,
} from '@netstorm/sim';
import {
  HASH_EVERY,
  Lockstep,
  REPORT_EVERY,
  type ClientMessage,
  type Kit,
  type Seat,
  type ServerMessage,
  type Settings,
} from '@netstorm/net';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);

export const kitOf = (name: string, theme: Kit['theme']): Kit => ({
  name,
  theme,
  known: [],
  altarLevel: 1,
  rank: 0,
});

/** The battle every player builds for himself from what the server told him. */
function worldOf(seats: readonly Seat[], settings: Settings): World {
  const seed = Number(settings.seed);
  const map = generateMap(seed, { sides: seats });
  return createMission(
    defs,
    seed,
    map,
    (id) => {
      const { name, theme, known, altarLevel } = seats.find((seat) => seat.id === id)!;
      return { name, theme, storm: 6400, tech: [...MULTIPLAYER_TECH, ...known], altarLevel };
    },
    { multiplayer: { spells: 'none', placement: 'balanced', interval: 60, respawn: 1, start: 1 } },
  );
}

/** A player with the computer's hands: he plays his own battle on the turns he is sent. */
export class Hand {
  world: World | null = null;
  you = 0;
  /** What brings him back when his line is lost. */
  key = '';
  readonly heard: ServerMessage[] = [];
  /** Commands of the turns, as they came. */
  readonly played: Command[] = [];
  private lockstep = new Lockstep(0);
  private readonly memory = createAiMemory();
  /** To play on in a battle that is not the same any more. */
  astray = false;

  constructor(private readonly say: (message: ClientMessage) => void) {}

  hear(message: ServerMessage): void {
    this.heard.push(message);

    if (message.t === 'start') {
      this.key = message.key;
    }

    if (message.t === 'start' || (message.t === 'resumed' && !this.world)) {
      this.you = message.you;
      this.world = worldOf(message.seats, message.settings);
      this.say({ t: 'at', tick: 0, hash: this.world.hash() });
    } else if (message.t === 'turn') {
      this.lockstep.receive(message.tick, message.commands);
      this.play();
    } else if (message.t === 'turns') {
      this.lockstep.receiveAll(message.from, message.to, message.commands);
      this.play();
    }
  }

  play(): void {
    const { world } = this;

    for (let turn = this.lockstep.take(); turn && world; ) {
      this.played.push(...turn);
      world.step(turn);
      world.drainEvents();

      if (this.astray) {
        world.players.get(1)!.storm++;
        this.astray = false;
      }

      if (world.tick % (3 * TPS) === this.you) {
        const commands = aiMove(world, { player: this.you, difficulty: 'baron' }, this.memory);

        if (commands.length) {
          this.say({ t: 'orders', commands });
        }
      }

      if (world.tick % REPORT_EVERY === 0) {
        const hash = world.tick % HASH_EVERY === 0 ? world.hash() : null;
        this.say({ t: 'at', tick: world.tick, hash });
      }

      turn = this.lockstep.take();
    }
  }
}
