import {
  ROTATION_MASK,
  type Command,
  type DeepReadonly,
  type Entity,
  type Facing,
} from '@netstorm/sim';
import type { Application, Container } from 'pixi.js';
import { unitSound, type Sounds } from '../audio/sound.js';
import { cellAt } from '../render/camera.js';
import { project, TH, TW } from '../render/projection.js';
import { CameraKeys } from './camera-keys.js';
import { Held } from './held.js';
import { MapOverlay, type MapOverlayOptions } from './map-overlay.js';
import { cursorOf, orderAt, signAt } from './orders.js';
import { Pointer } from './pointer.js';
import {
  anchorFor,
  entityAt,
  entityUnderFinger,
  fingerOn,
  hasFacing,
  type Tool,
} from './ui-state.js';

const FINGER = 22; // screen pixels to each side of a touch that it still means
const HELD_DOWN = 0.33; // of the screen's height: where a thing taken with a finger is first held
const SIGN_TICKS = 5; // what the cursor tells is looked up anew this often

type View = DeepReadonly<Entity>;
type Cell = { x: number; y: number };

export interface ControlsOptions extends Omit<MapOverlayOptions, 'held'> {
  app: Application;
  camera: Container;
  submit: (command: Command) => void;
  sounds: Sounds;
  /** Look through the next side's eyes, when watching the computer play. */
  nextViewer: () => void;
  /** Called after the interface state changed and the panels should be redrawn. */
  changed: () => void;
  /** Called with the unit the player has clicked on. */
  picked: (id: number) => void;
  togglePause: () => void;
  /** Whether a tutorial lets the player take bridge in hand or salvage a unit; it tells him why
   * not. */
  allows: (what: 'bridge' | 'salvage') => boolean;
  /** Open the menu of the selected unit at a point on the screen. */
  context: (x: number, y: number) => void;
}

/** Browser input becomes commands; only the fixed-step loop submits them to the world. */
export function createControls(options: ControlsOptions) {
  const { world, ui, app, camera, changed, sounds } = options;
  // Watching, the screen gives no orders: everything stays as a look only.
  const submit = (command: Command) => {
    if (!ui.watching) {
      options.submit(command);
    }
  };
  const held = new Held(world, ui);
  const overlay = new MapOverlay({ ...options, held });
  const abort = new AbortController();
  const { signal } = abort;
  // Before anything answers the press: the panels are touched as well as the map.
  window.addEventListener(
    'pointerdown',
    (ev) => {
      const touch = ev.pointerType === 'touch';

      if (touch !== ui.touch) {
        ui.touch = touch;
        changed();
      }
    },
    { signal, capture: true },
  );
  const cameraKeys = new CameraKeys(camera, signal);
  const pointer = new Pointer({
    canvas: app.canvas,
    camera,
    signal,
    grabbed: (x, y) => (overHeld(x, y) ? ui.hover : null),
    hover: hold,
    tap,
    menu: (x, y) => secondary(x, y, ui.touch),
  });
  /** What the cursor was last chosen for. */
  let signed = '';

  function selectedUnit(): View | undefined {
    return ui.selected === null ? undefined : world.entities.get(ui.selected);
  }

  /** The panels and what is drawn over the map show the state as it is now. */
  function refresh(): void {
    changed();
    drawOverlay();
  }

  function setTool(tool: Tool): void {
    // A free slot has nothing to take, and what is in hand stays there.
    if (tool.kind === 'piece' && !(options.allows('bridge') && held.take(tool.hand))) {
      return;
    }

    ui.tool = ui.watching ? { kind: 'select' } : tool;

    if (held.any) {
      sounds.play('getpiece');
    }

    // Taken with a finger, it is held in the open until the map is touched: above the middle, for
    // on a narrow screen the panel takes the lower part.
    if (ui.touch && held.any && !inSight(ui.hover)) {
      ui.hover = cellAt(camera, app.screen.width / 2, app.screen.height * HELD_DOWN);
    }

    refresh();
  }

  /** Whether a cell can be seen: on the screen and under no panel. */
  function inSight({ x, y }: Cell): boolean {
    const { sx, sy } = project(x + 1 / 2, y + 1 / 2);
    const at = camera.toGlobal({ x: sx, y: sy });
    return document.elementFromPoint(at.x, at.y) === app.canvas;
  }

  function own(entity: View | undefined): boolean {
    return !!entity && 'owner' in entity && entity.owner === ui.viewer;
  }

  function salvage(entity: View | undefined): void {
    if (
      (entity?.kind === 'building' || entity?.kind === 'transport')
      && entity.owner === ui.viewer
      && options.allows('salvage')
    ) {
      submit({ t: 'salvage', player: ui.viewer, target: entity.id });
    }
  }

  /** How many cells to each side a finger covers. */
  function fingertip(): Cell {
    return {
      x: Math.ceil(FINGER / (TW * camera.scale.x)),
      y: Math.ceil(FINGER / (TH * camera.scale.y)),
    };
  }

  function overHeld(clientX: number, clientY: number): boolean {
    return held.any && fingerOn(held.cells(), cellAt(camera, clientX, clientY), fingertip());
  }

  /** Hold what is in hand over a cell. */
  function hold(cell: Cell): void {
    if (cell.x !== ui.hover.x || cell.y !== ui.hover.y) {
      ui.hover = cell;
      drawOverlay();
    }
  }

  function turnFacing(): void {
    ui.facing = ((ui.facing + 1) & ROTATION_MASK) as Facing;
  }

  /** Turn what is in hand: a gun by its facing, a piece of bridge by its shape. */
  function turn(): void {
    if (held.aimed) {
      turnFacing();
    } else {
      ui.rot = (ui.rot + 1) & ROTATION_MASK;
      sounds.play('rotatepiece');
    }

    refresh();
  }

  function tap(clientX: number, clientY: number, touch: boolean): void {
    const cell = cellAt(camera, clientX, clientY);

    // With no cursor to aim by, the first touch shows where the thing in hand would lie, and one
    // on it there lays it.
    if (touch && held.any) {
      if (overHeld(clientX, clientY)) {
        primary(ui.hover);
      } else {
        hold(cell);
      }

      return;
    }

    ui.hover = cell;
    primary(cell, touch);
  }

  /** A left click or tap on a cell of the map. */
  function primary({ x, y }: Cell, touch = false): void {
    const { tool } = ui;

    if (tool.kind === 'piece') {
      const drop = { player: ui.viewer, hand: tool.hand, x, y, rot: ui.rot };
      submit({ t: 'dropPiece', ...drop });

      // As in the original, the hand is empty once the piece is laid; where it cannot lie, it stays
      // in hand.
      if (world.canDropPiece(drop) === null) {
        setTool({ kind: 'select' });
      }
    } else if (tool.kind === 'build') {
      const def = world.def(tool.type);
      submit({
        t: 'build',
        player: ui.viewer,
        type: def.id,
        ...anchorFor(def, x, y),
        ...(hasFacing(def) ? { facing: ui.facing } : {}),
      });
    } else {
      const target = entityAt(world, x, y, ui.viewer);

      // What is salvaged is gone: only what the finger is right on.
      if (tool.kind === 'salvage') {
        salvage(target);
        return;
      }

      // A finger that gives no order where it is means what it nearly touched.
      const selected = commanded();
      const ordered = selected && orderAt(world, ui.viewer, selected, x, y, target);
      const near =
        touch && !target && !ordered
          ? entityUnderFinger(world, { x, y }, ui.viewer, fingertip())
          : undefined;

      if (near) {
        point(near.x, near.y, near);
      } else {
        point(x, y, target);
      }
    }
  }

  /** With nothing in hand a click orders the selected unit about or selects another. */
  function point(x: number, y: number, target: View | undefined): void {
    if (order(x, y, target)) {
      // The unit answers its order: a carrier sent for something with its pickup sound. A Priest or
      // a captive sent to the Altar is only a walk.
      const altar =
        target?.kind === 'building' || (target?.kind === 'priest' && target.chainedAt !== null);
      voice(selectedUnit(), target && !altar ? 'pickup' : 'move');
      return;
    }

    ui.selected = target?.id ?? null;

    if (target) {
      options.picked(target.id);
    }

    voice(target, 'move');
    refresh();
  }

  /**
   * The sound of a unit the player has just picked or ordered. A unit is heard when the player
   * turns to it, not for what it does by itself. One with no sound of its own, and anything that
   * is not the player's, gives the plain click.
   */
  function voice(entity: View | undefined, what: 'move' | 'pickup' | 'drop'): void {
    if (!entity) {
      return;
    }

    const type = 'type' in entity ? entity.type : entity.kind; // a Priest's type is his kind
    sounds.play((own(entity) ? unitSound(sounds.index, type, what) : undefined) ?? 'select');
  }

  /** The viewer's own unit that is selected and takes orders. */
  function commanded(): View | undefined {
    const selected = selectedUnit();
    return !ui.watching && own(selected) ? selected : undefined;
  }

  /** Give the selected unit an order for the clicked spot; false when the click is a selection. */
  function order(x: number, y: number, target: View | undefined): boolean {
    const selected = commanded();
    const given = selected && orderAt(world, ui.viewer, selected, x, y, target);

    if (given) {
      submit(given.command);
    }

    return !!given;
  }

  /** Let the cursor tell what a click would do. The way there is looked for twice a second. */
  function drawSign(target: View | undefined): void {
    const { x, y } = ui.hover;
    const now = `${x},${y},${ui.selected},${target?.id},${ui.tool.kind},${Math.floor(world.tick / SIGN_TICKS)}`;

    if (now === signed) {
      return;
    }

    signed = now;
    const sign =
      ui.tool.kind === 'select' ? signAt(world, ui.viewer, commanded(), x, y, target) : 'pick';
    app.canvas.style.cursor = cursorOf(sign);
  }

  function drawOverlay(): void {
    // Taken again before the order to lay it was carried out: it is on the map now.
    if (held.gone) {
      setTool({ kind: 'select' });
      return;
    }

    const hovered = entityAt(world, ui.hover.x, ui.hover.y, ui.viewer);
    overlay.draw(hovered);
    drawSign(hovered);
  }

  /** Escape, or a right click with nothing to turn: drop the current tool, then the selection. */
  function cancel(): void {
    if (ui.tool.kind !== 'select') {
      setTool({ kind: 'select' });
    } else if (ui.selected !== null) {
      ui.selected = null;
      refresh();
    }
  }

  /**
   * Right click or long press: "To rotate a bridge 90 degrees simply right-click", and so for a
   * unit that is aimed. With nothing in hand, the unit there is selected and its menu opened, as
   * "Right Click on a window or unit to get a menu of commands" of the original. Anywhere else it
   * cancels.
   */
  function secondary(clientX: number, clientY: number, touch: boolean): void {
    if (held.turns) {
      turn();
      return;
    }

    const cell = cellAt(camera, clientX, clientY);
    const slack = touch ? fingertip() : { x: 0, y: 0 };
    const target =
      ui.tool.kind === 'select' ? entityUnderFinger(world, cell, ui.viewer, slack) : undefined;

    if (!target) {
      cancel();
      return;
    }

    ui.selected = target.id;
    voice(target, 'move');
    refresh();
    options.context(clientX, clientY);
  }

  function onKey(ev: KeyboardEvent): void {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) {
      return;
    }

    if (cameraKeys.press(ev.key)) {
      ev.preventDefault();
      refresh();
      return;
    }

    switch (ev.key.toLowerCase()) {
      case 'r':
      case 'к':
        turn();
        break;
      case 'f':
      case 'а':
        // F turns the gun to be laid, whatever is in hand.
        turnFacing();
        refresh();
        break;
      case 'escape':
        cancel();
        refresh();
        break;
      case ' ':
        ev.preventDefault();
        options.togglePause();
        refresh();
        break;
      case 'delete':
        salvage(selectedUnit());
        refresh();
        break;
      case 'tab':
        if (ui.watching) {
          ev.preventDefault();
          options.nextViewer();
        }

        break;
      default: {
        const slot = Number(ev.key);

        if (!ui.watching && Number.isInteger(slot) && slot >= 1 && slot <= world.bridgeSlots) {
          setTool({ kind: 'piece', hand: slot - 1 });
        }
      }
    }
  }

  window.addEventListener('keydown', onKey, { signal });

  /** An order for the selected unit, whatever it is: the world refuses what it cannot do. */
  function command(give: (selected: number) => Command): void {
    if (ui.selected !== null) {
      submit(give(ui.selected));
    }
  }

  return {
    setTool,
    drawOverlay,
    /** A frame of the screen, `ms` after the last: the camera moves, and what is drawn over the
     * map. */
    updateCamera(ms: number): void {
      cameraKeys.advance(ms);
      overlay.advance(ms);
      pointer.follow();
    },
    turn,
    /** Lay what is in hand where it is held. */
    lay: () => primary(ui.hover),
    cancel,
    dropSelected() {
      command((transport) => ({ t: 'dropCargo', player: ui.viewer, transport }));
      voice(selectedUnit(), 'drop');
    },
    deliverSelected() {
      const unit = selectedUnit();

      if (unit?.kind === 'transport' && unit.carrying !== null) {
        const { id, carrying } = unit;
        submit({ t: 'capturePriest', player: ui.viewer, transport: id, target: carrying });
      }
    },
    castSelected: () => command((transport) => ({ t: 'castSpell', player: ui.viewer, transport })),
    meltdownSelected: () => command((target) => ({ t: 'meltdown', player: ui.viewer, target })),
    sendStorm: (to: number, amount: number) =>
      submit({ t: 'sendStorm', player: ui.viewer, to, amount }),
    alliance: (to: number, wish: boolean) => submit({ t: 'alliance', player: ui.viewer, to, wish }),
    salvageSelected: () => salvage(selectedUnit()),
    produceSelected: (type: string) =>
      command((workshop) => ({ t: 'produce', player: ui.viewer, workshop, type })),
    upgradeSelected: () =>
      command((workshop) => ({ t: 'upgradeWorkshop', player: ui.viewer, workshop })),
    dispose() {
      cameraKeys.cancel();
      pointer.dispose();
      abort.abort();
    },
  };
}
