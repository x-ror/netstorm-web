import { TPS, type Event, type WorldView } from '@netstorm/sim';
import type { LogLine } from '../ui/hud-model.js';
import { describeEvent } from '../ui/messages.js';

/** What is told of the battle in the log of the panels: the events, gathered until the next refresh,
 * and whatever else there is to say. */
export class BattleLog {
  private readonly pending: Event[] = [];
  private nextId = 0;

  constructor(
    private readonly world: WorldView,
    private readonly viewer: () => number,
    private readonly write: (lines: LogLine[]) => void,
  ) {}

  note(event: Event): void {
    this.pending.push(event);
  }

  /** A line that is no event of the battle's. */
  tell(text: string, tone = 'bad'): void {
    this.write([this.line(this.world.tick, text, tone)]);
  }

  /** Write down the events noted since the last time. */
  flush(): void {
    this.write(
      this.pending.splice(0).flatMap((event) => {
        const said = describeEvent(this.world, this.viewer(), event);
        return said ? [this.line(event.tick, said.text, said.tone)] : [];
      }),
    );
  }

  private line(tick: number, text: string, tone: string): LogLine {
    return { id: this.nextId++, time: `${(tick / TPS).toFixed(1)}s`, text, tone };
  }
}
