import { PIECES, rotatePiece, type WorldView } from '@netstorm/sim';
import { anchorFor, hasFacing, type UiState } from './ui-state.js';

/** What the player has in hand to be laid on the map: a piece of bridge or a unit. */
export class Held {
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

  /** The place in the hand of the piece of bridge that is held; less than none for no piece. */
  get slot(): number {
    const { tool, viewer } = this.ui;
    const { hand } = this.world.players.get(viewer)!;
    return tool.kind === 'piece' ? Math.min(tool.hand, hand.length - 1) : -1;
  }

  /** The piece of bridge that is held. */
  get piece(): number | undefined {
    return this.world.players.get(this.ui.viewer)!.hand[this.slot]?.piece;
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
