import {
  PIECES,
  rotatePiece,
  type DeepReadonly,
  type HandPiece,
  type WorldView,
} from '@netstorm/sim';
import { anchorFor, hasFacing, type UiState } from './ui-state.js';

/** What the player has in hand to be laid on the map: a piece of bridge or a unit. */
export class Held {
  /** The very piece that was taken: the next one in its slot is another. */
  private taken: DeepReadonly<HandPiece> | null = null;

  constructor(
    private readonly world: WorldView,
    private readonly ui: UiState,
  ) {}

  get any(): boolean {
    const { kind } = this.ui.tool;
    return kind === 'piece' || kind === 'build';
  }

  /** Whether it is a unit that is aimed when it is laid. */
  get aimed(): boolean {
    const { tool } = this.ui;
    return tool.kind === 'build' && hasFacing(this.world.def(tool.type));
  }

  /** Whether it can be turned: a piece of bridge, or a unit that is aimed. */
  get turns(): boolean {
    return this.ui.tool.kind === 'piece' || this.aimed;
  }

  /** The slot of the piece of bridge that is held; less than none for no piece. */
  get slot(): number {
    const { tool } = this.ui;
    return tool.kind === 'piece' ? tool.hand : -1;
  }

  /** The piece of bridge that is held. */
  get piece(): number | undefined {
    return this.inSlot(this.slot)?.piece;
  }

  /** Whether the piece that was held has been laid since, and its slot is free or another's. */
  get gone(): boolean {
    return this.ui.tool.kind === 'piece' && this.inSlot(this.slot) !== this.taken;
  }

  /** Take the piece in a slot; false with none there. */
  take(slot: number): boolean {
    this.taken = this.inSlot(slot);
    return this.taken !== null;
  }

  private inSlot(slot: number): DeepReadonly<HandPiece> | null {
    return this.world.players.get(this.ui.viewer)!.hand[slot] ?? null;
  }

  /** The cells it would lie on where it is held now. */
  cells(): [number, number][] {
    const { tool, hover, rot } = this.ui;

    if (tool.kind === 'build') {
      const def = this.world.def(tool.type);
      const at = anchorFor(def, hover.x, hover.y);
      return Array.from({ length: def.footX * def.footY }, (_, i) => [
        at.x + (i % def.footX),
        at.y + Math.floor(i / def.footX),
      ]);
    }

    const { piece } = this;
    return piece === undefined
      ? []
      : rotatePiece(PIECES[piece]!, rot).map(([dx, dy]) => [hover.x + dx, hover.y + dy]);
  }
}
