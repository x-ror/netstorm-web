import { H, W, type WorldView } from '@netstorm/sim';

/** What the picture of a cell of ground is made of. */
export type Ground = Pick<WorldView, 'terrain' | 'owner' | 'links' | 'veils' | 'players'>;

/**
 * Which rows of the map look otherwise than when they were last drawn. An archipelago has some
 * fifteen thousand cells of ground, too many to draw anew for each piece of bridge laid.
 */
export class GroundRows {
  private readonly terrain = new Uint8Array(W * H);
  private readonly owner = new Uint8Array(W * H);
  private readonly links = new Uint8Array(W * H);
  private veils = new Set<number>();
  /** The Furies of the sides: their ground takes its look from them. */
  private themes = '';

  /** The rows to draw, from the north. A cell's picture depends on those around it as well, so the
   * rows beside a change are among them. `all`: every row, as for another side's eyes. */
  take(world: Ground, all = false): number[] {
    const themes = [...world.players.values()].map(({ id, theme }) => `${id}${theme}`).join();
    const every = all || themes !== this.themes;
    const dirty = new Uint8Array(H);
    const mark = (cell: number) => {
      dirty[Math.floor(cell / W)] = 1;
    };
    this.themes = themes;

    for (const grid of ['terrain', 'owner', 'links'] as const) {
      const [now, drawn] = [world[grid], this[grid]];

      for (let i = 0; i < drawn.length; i++) {
        if (now[i] !== drawn[i]) {
          drawn[i] = now[i]!;
          mark(i);
        }
      }
    }

    const veils = new Set(world.veils.keys());
    [...veils].filter((cell) => !this.veils.has(cell)).forEach(mark);
    [...this.veils].filter((cell) => !veils.has(cell)).forEach(mark);
    this.veils = veils;
    const rows = Array.from({ length: H }, (_, y) => y);
    return every ? rows : rows.filter((y) => dirty[y - 1] || dirty[y] || dirty[y + 1]);
  }
}
