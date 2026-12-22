import { type Application, Container, type Graphics, Sprite, type Texture } from 'pixi.js';
import {
  atAltar,
  captiveOf,
  centreOf,
  holdsCaptive,
  DIRS,
  huntRadius,
  PIECES,
  pieceEnds,
  ROTATION_MASK,
  rotateLinks,
  rotatePiece,
  RUNE_PLACES,
  type Command,
  type DeepReadonly,
  type Entity,
  type Facing,
  type UnitDef,
  type WorldView,
} from '@netstorm/sim';
import { project, TW, TH } from './projection.js';
import { hotSpots } from './assets.js';
import { unitSound, type Sounds } from './sound.js';
import { bridgeSlot } from './texture-selection.js';
import { cellAt, moveCamera, zoomAt } from './camera.js';
import { EnergyRings, type EnergySource } from './energy-ring.js';
import { createPreview, shapeOf } from './placement.js';
import { anchorFor, entityAt, hasFacing, type Tool, type UiState } from './ui-state.js';

const ZOOM_IN = 1.1;
const ZOOM_OUT = 0.9;
const PINCH_STEP = 1.3; // how far apart the fingers go for one zoom level
const PAN_SPEED = 480; // CSS pixels per second, independent of OS key repeat
const CAMERA_MAX_DELTA = 100; // do not replay a stalled navigation gesture
const MS_PER_SECOND = 1000;
const DRAG_THRESHOLD = 6; // screen pixels a press may move and still count as a click
const LONG_PRESS = 500; // milliseconds a finger rests on a unit to open its menu
const CELL_HALF = 0.5;
const ARC_TAN = 0.577; // tan 30°, half the width of the Crossbow's arc at a distance of one
// Size, in cells, of the mark at an open end of a piece: across the edge and along it.
const END_DEPTH = 0.3;
const END_WIDTH = 0.6;
const PLANK_DROP = 9; // from the top of a cell down to the hot spot of its Bridge frame
const COLOR = {
  plank: 0xffffff,
  misfit: 0xff0000, // a piece that cannot lie, as measured on the screen of the original
  valid: 0xffd166,
  invalid: 0xff4444,
  end: 0xffffff,
  hover: 0x9fd3ff,
  path: 0x9fd3ff,
  energy: 0x66ccff,
  reach: 0xff9f43,
} as const;
const GHOST_ALPHA = 0.5;
const ENERGY_ALPHA = 0.35;
const REACH_ALPHA = 0.8; // the reach of the unit in hand or selected, over the faint energy circles
const PATH_DOT = 1.5;
const AIM_DISTANCE = 3; // cells from the cursor to the cannon aim marker
const AIM_RADIUS = 2;

type View = DeepReadonly<Entity>;

function cellPoly(x: number, y: number): number[] {
  return rectPoly(x, y, 1, 1);
}

/** Outline of a rectangle of cells. */
function rectPoly(x: number, y: number, w: number, h: number): number[] {
  const { sx, sy } = project(x, y);
  return [sx, sy, sx + w * TW, sy, sx + w * TW, sy + h * TH, sx, sy + h * TH];
}

function footprint(entity: View): number[] {
  return entity.kind === 'building'
    ? rectPoly(entity.x, entity.y, entity.fx, entity.fy)
    : cellPoly(entity.x, entity.y);
}

/** Whether a unit is a source of Energy: a Temple or a Generator. */
function givesEnergy(def: Readonly<UnitDef>): boolean {
  return def.cls === 'Energy' || def.group === 'battery';
}

/** First cell, along one axis, of a cannon's line of fire in direction `d` (-1, 0 or 1). */
function lineStart(d: number, origin: number, foot: number, centre: number, range: number): number {
  if (d > 0) {
    return origin + foot;
  }

  return d < 0 ? origin - range : centre;
}

/** Browser input becomes commands; only the fixed-step loop submits them to the world. */
export function createControls(options: {
  world: WorldView;
  ui: UiState;
  app: Application;
  camera: Container;
  overlay: Graphics;
  /** Where the piece under the cursor is drawn, and the textures to draw it with. */
  ghost: Container;
  textures: ReadonlyMap<string, Texture>;
  /** Where in the far cell of its footprint the hot spot of a type lies. */
  hotFeet: ReadonlyMap<string, readonly [number, number]>;
  submit: (command: Command) => void;
  sounds: Sounds;
  /** Look through the next side's eyes, when watching the computer play. */
  nextViewer: () => void;
  /** Called after the interface state changed and the panels should be redrawn. */
  changed: () => void;
  /** Called with the unit the player has clicked on. */
  picked: (id: number) => void;
  togglePause: () => void;
  /** Open the menu of the selected unit at a point on the screen. */
  context: (x: number, y: number) => void;
}) {
  const { world, ui, app, camera, overlay, ghost, textures, changed, sounds } = options;
  // Watching, the screen gives no orders: everything stays as a look only.
  const submit = (command: Command) => {
    if (!ui.watching) {
      options.submit(command);
    }
  };
  const rings = new EnergyRings(ghost.addChild(new Container()), textures);
  /** The Temple or Generator under the cursor. */
  let held: EnergySource | null = null;
  const planks = ghost.addChild(new Container());
  const preview = createPreview({
    world,
    layer: ghost.addChild(new Container()),
    textures,
    hotFeet: options.hotFeet,
  });
  const abort = new AbortController();
  const signal = abort.signal;

  function setTool(tool: Tool): void {
    ui.tool = ui.watching ? { kind: 'select' } : tool;
    changed();
    drawOverlay();
  }

  function own(entity: View | undefined): boolean {
    return !!entity && 'owner' in entity && entity.owner === ui.viewer;
  }

  function salvage(entity: View | undefined): void {
    if (
      (entity?.kind === 'building' || entity?.kind === 'transport')
      && entity.owner === ui.viewer
    ) {
      submit({ t: 'salvage', player: ui.viewer, target: entity.id });
    }
  }

  function handIndex(tool: Extract<Tool, { kind: 'piece' }>): number {
    return Math.min(tool.hand, world.players.get(ui.viewer)!.hand.length - 1);
  }

  /** A left click or tap on map cell (x, y). */
  function primary(x: number, y: number): void {
    const tool = ui.tool;

    if (tool.kind === 'piece') {
      const hand = handIndex(tool);

      if (hand >= 0) {
        submit({ t: 'dropPiece', player: ui.viewer, hand, x, y, rot: ui.rot });
      }

      return;
    }

    if (tool.kind === 'build') {
      const def = world.def(tool.type);
      submit({
        t: 'build',
        player: ui.viewer,
        type: def.id,
        ...anchorFor(def, x, y),
        ...(hasFacing(def) ? { facing: ui.facing } : {}),
      });
      return;
    }

    const target = entityAt(world, x, y, ui.viewer);

    if (tool.kind === 'salvage') {
      salvage(target);
      return;
    }

    if (order(x, y, target)) {
      // The unit answers its order: a carrier sent for something with its pickup sound. A Priest or
      // a captive sent to the Altar is only a walk.
      const altar =
        target?.kind === 'building' || (target?.kind === 'priest' && target.chainedAt !== null);
      voice(world.entities.get(ui.selected!), target && !altar ? 'pickup' : 'move');
      return;
    }

    ui.selected = target?.id ?? null;

    if (target) {
      options.picked(target.id);
    }

    voice(target, 'move');
    changed();
    drawOverlay();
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

  /** The own Priest sent to the own Altar with a captive on it goes to the rune he is to ward; false
   * when he is there already, or there is no rune for him. */
  function toRune(priest: View, altar: View | undefined): boolean {
    const captive = altar?.kind === 'building' ? captiveOf(world, altar.id) : undefined;
    const place = captive && RUNE_PLACES[captive.runes];

    if (!place || altar?.kind !== 'building' || atAltar(priest.x, priest.y, altar)) {
      return false;
    }

    submit({
      t: 'movePriest',
      player: ui.viewer,
      x: altar.x + place[0],
      y: altar.y + place[1],
    });
    return true;
  }

  /** An own carrier sent to an Altar, the own or an ally's, with the enemy Priest it holds chains him
   * there. */
  function toAltar(carrier: View, altar: View | undefined): boolean {
    if (
      carrier.kind !== 'transport'
      || carrier.carrying === null
      || !holdsCaptive(world, carrier)
      || altar?.kind !== 'building'
      || world.def(altar.type).cls !== 'Altar'
      || world.hostile(altar.owner, ui.viewer)
    ) {
      return false;
    }

    if (!own(altar)) {
      const [x, y] = centreOf(altar);
      submit({ t: 'moveTransport', player: ui.viewer, transport: carrier.id, x, y });
      return true;
    }

    submit({
      t: 'capturePriest',
      player: ui.viewer,
      transport: carrier.id,
      target: carrier.carrying,
    });
    return true;
  }

  /** Give the selected unit an order for the clicked spot; false when the click is a selection. */
  function order(x: number, y: number, target: View | undefined): boolean {
    const selected = ui.selected === null ? undefined : world.entities.get(ui.selected);

    if (ui.watching || !selected || !own(selected)) {
      return false;
    }

    // A click on a captive is one on the Altar that holds him.
    const altar =
      target?.kind === 'priest' && target.chainedAt !== null
        ? world.entities.get(target.chainedAt)
        : target;

    if (toAltar(selected, altar)) {
      return true;
    }

    if (own(target) || own(altar)) {
      return selected.kind === 'priest' && toRune(selected, altar);
    }

    // The Priest fetches crystals as a transport does; everything else is for transports only.
    if ((selected.kind === 'transport' || selected.kind === 'priest') && target) {
      const transport = selected.id;

      if (target.kind === 'geyser') {
        submit({ t: 'collect', player: ui.viewer, transport, geyser: target.id });
        return true;
      }

      if (target.kind === 'crystal') {
        submit({ t: 'pickupCrystal', player: ui.viewer, transport, crystal: target.id });
        return true;
      }

      if (selected.kind === 'transport' && target.kind === 'obelisk') {
        submit({ t: 'takeSpell', player: ui.viewer, transport, obelisk: target.id });
        return true;
      }

      // A fallen enemy Priest is carried off to the Altar; where the mission allows it, a friendly
      // one is carried home to safety.
      const friend = target.kind === 'priest' && !world.hostile(ui.viewer, target.owner);

      if (
        selected.kind === 'transport'
        && target.kind === 'priest'
        && (friend ? world.anyCapture : target.state === 'down')
      ) {
        submit({ t: 'capturePriest', player: ui.viewer, transport, target: target.id });
        return true;
      }
    }

    if (selected.kind === 'priest' && target?.kind !== 'building') {
      submit({ t: 'movePriest', player: ui.viewer, x, y });
      return true;
    }

    // "Left-click someplace legal, and the Transport will move there."
    if (selected.kind === 'transport' && target?.kind !== 'building') {
      submit({ t: 'moveTransport', player: ui.viewer, transport: selected.id, x, y });
      return true;
    }

    return false;
  }

  /** Right click or Escape: drop the current tool, then the selection. */
  function cancel(): void {
    if (ui.tool.kind !== 'select') {
      setTool({ kind: 'select' });
    } else if (ui.selected !== null) {
      ui.selected = null;
      changed();
      drawOverlay();
    }
  }

  /**
   * Right click or long press: with nothing in hand, the unit there is selected and its menu
   * opened, as "Right Click on a window or unit to get a menu of commands" of the original.
   * Anywhere else it cancels, as before.
   */
  function secondary(clientX: number, clientY: number): void {
    const cell = cellAt(camera, clientX, clientY);
    const target =
      ui.tool.kind === 'select' ? entityAt(world, cell.x, cell.y, ui.viewer) : undefined;

    if (!target) {
      cancel();
      return;
    }

    ui.selected = target.id;
    voice(target, 'move');
    changed();
    drawOverlay();
    options.context(clientX, clientY);
  }

  // --- pointer: mouse, pen and touch
  const pointers = new Map<number, { x: number; y: number }>();
  let press: {
    id: number;
    button: number;
    x: number;
    y: number;
    cx: number;
    cy: number;
    moved: boolean;
  } | null = null;
  let pinch: number | null = null; // distance between two touches
  let hold: ReturnType<typeof setTimeout> | undefined;

  const distance = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  app.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault(), { signal });
  app.canvas.addEventListener(
    'pointerdown',
    (ev) => {
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

      clearTimeout(hold);

      if (pointers.size === 2) {
        pinch = distance();
        press = null;
        return;
      }

      press = {
        id: ev.pointerId,
        button: ev.button,
        x: ev.clientX,
        y: ev.clientY,
        cx: camera.x,
        cy: camera.y,
        moved: false,
      };

      if (ev.pointerType === 'touch') {
        const held = press;
        hold = setTimeout(() => {
          if (press === held && !held.moved) {
            press = null; // the finger lifting later is not a tap
            secondary(held.x, held.y);
          }
        }, LONG_PRESS);
      }
    },
    { signal },
  );

  window.addEventListener(
    'pointermove',
    (ev) => {
      if (pointers.has(ev.pointerId)) {
        pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      }

      if (pinch !== null && pointers.size === 2) {
        const now = distance();
        const [a, b] = [...pointers.values()];
        // The zoom goes by levels: a step each time the fingers have moved far enough apart.
        const ratio = now / (pinch || now);

        if (ratio > PINCH_STEP || ratio < 1 / PINCH_STEP) {
          zoomAt(camera, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2, ratio);
          pinch = now;
        }

        return;
      }

      if (press && press.id === ev.pointerId) {
        const dx = ev.clientX - press.x;
        const dy = ev.clientY - press.y;
        press.moved ||= Math.hypot(dx, dy) > DRAG_THRESHOLD;
        // The left mouse button keeps clicking; other buttons and a finger drag the camera.
        const pans = press.button !== 0 || ev.pointerType === 'touch';

        if (pans && press.moved) {
          moveCamera(camera, press.cx + dx, press.cy + dy);
        }
      }

      if (ev.target === app.canvas) {
        const cell = cellAt(camera, ev.clientX, ev.clientY);

        if (cell.x !== ui.hover.x || cell.y !== ui.hover.y) {
          ui.hover = cell;
          drawOverlay();
        }
      }
    },
    { signal },
  );

  const release = (ev: PointerEvent) => {
    pointers.delete(ev.pointerId);

    if (pointers.size < 2) {
      pinch = null;
    }

    if (!press || press.id !== ev.pointerId) {
      return;
    }

    clearTimeout(hold);
    const click = !press.moved && ev.type === 'pointerup';
    const button = press.button;
    press = null;

    if (!click) {
      return;
    }

    if (button === 0) {
      const cell = cellAt(camera, ev.clientX, ev.clientY);
      ui.hover = cell;
      primary(cell.x, cell.y);
    } else if (button === 2) {
      secondary(ev.clientX, ev.clientY);
    }
  };
  window.addEventListener('pointerup', release, { signal });
  window.addEventListener('pointercancel', release, { signal });

  app.canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      zoomAt(camera, ev.clientX, ev.clientY, ev.deltaY < 0 ? ZOOM_IN : ZOOM_OUT);
    },
    { signal, passive: false },
  );

  /** Whether the tool in hand is a unit that is aimed when it is laid. */
  function aiming(): boolean {
    return ui.tool.kind === 'build' && hasFacing(world.def(ui.tool.type));
  }

  // --- keyboard
  const PAN: Record<string, [number, number]> = {
    ArrowLeft: [1, 0],
    ArrowRight: [-1, 0],
    ArrowUp: [0, 1],
    ArrowDown: [0, -1],
  };
  const panKeys = new Set<string>();
  let pointer: { x: number; y: number } | undefined;
  app.canvas.addEventListener(
    'pointermove',
    (ev) => {
      pointer = { x: ev.clientX, y: ev.clientY };
    },
    { signal },
  );
  app.canvas.addEventListener(
    'pointerleave',
    () => {
      pointer = undefined;
    },
    { signal },
  );
  let motionX = camera.x;
  let motionY = camera.y;
  let displayedX = camera.x;
  let displayedY = camera.y;
  const cancelCamera = () => {
    panKeys.clear();
    motionX = camera.x;
    motionY = camera.y;
  };
  window.addEventListener('keyup', (ev) => panKeys.delete(ev.key), { signal });
  window.addEventListener('blur', cancelCamera, { signal });
  document.addEventListener('visibilitychange', cancelCamera, { signal });

  function updateCamera(deltaMS: number): void {
    // A drag, minimap target or cursor-centred zoom takes precedence immediately.
    if (camera.x !== displayedX || camera.y !== displayedY) {
      motionX = camera.x;
      motionY = camera.y;
    }

    if (panKeys.size && Number.isFinite(deltaMS)) {
      let dx = 0;
      let dy = 0;

      for (const key of panKeys) {
        const direction = PAN[key]!;
        dx += direction[0];
        dy += direction[1];
      }

      const length = Math.max(1, Math.hypot(dx, dy));
      const travel = (PAN_SPEED * Math.max(0, Math.min(CAMERA_MAX_DELTA, deltaMS))) / MS_PER_SECOND;
      motionX += (dx * travel) / length;
      motionY += (dy * travel) / length;
      moveCamera(camera, motionX, motionY);
    }

    displayedX = camera.x;
    displayedY = camera.y;
    preview.advance(deltaMS);
    rings.advance(energySources(), world.energyRange, deltaMS);

    if (pointer) {
      const cell = cellAt(camera, pointer.x, pointer.y);

      if (cell.x !== ui.hover.x || cell.y !== ui.hover.y) {
        ui.hover = cell;
        drawOverlay();
      }
    }
  }

  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) {
        return;
      }

      const key = ev.key.toLowerCase();
      const slot = Number(ev.key);
      const pan = PAN[ev.key];

      if (pan) {
        panKeys.add(ev.key);
        ev.preventDefault();
      } else if ((key === 'r' || key === 'к') && !aiming()) {
        ui.rot = (ui.rot + 1) & ROTATION_MASK;
        sounds.play('rotatepiece');
      } else if (key === 'r' || key === 'к' || key === 'f' || key === 'а') {
        // R turns whatever is in hand, a gun as well as a piece; F turns the gun alone.
        ui.facing = ((ui.facing + 1) & ROTATION_MASK) as Facing;
      } else if (key === 'escape') {
        cancel();
      } else if (key === ' ') {
        ev.preventDefault();
        options.togglePause();
      } else if (key === 'delete') {
        salvage(ui.selected === null ? undefined : world.entities.get(ui.selected));
      } else if (key === 'tab' && ui.watching) {
        ev.preventDefault();
        options.nextViewer();
        return;
      } else if (ui.watching) {
        return;
      } else if (Number.isInteger(slot) && slot >= 1 && slot <= world.bridgeSlots) {
        ui.tool = { kind: 'piece', hand: slot - 1 };
      } else {
        return;
      }

      changed();
      drawOverlay();
    },
    { signal },
  );

  // --- overlay: placement ghost, energy circles, selection
  function drawGhost(): void {
    const { x, y } = ui.hover;
    const tool = ui.tool;
    let cells: [number, number][] = [];
    let error = false;

    planks.removeChildren().forEach((plank) => plank.destroy());
    held = null;

    if (tool.kind !== 'build') {
      preview.hide();
    }

    if (tool.kind === 'piece') {
      const piece = world.players.get(ui.viewer)!.hand[handIndex(tool)];
      cells = piece
        ? rotatePiece(PIECES[piece.piece]!, ui.rot).map(([dx, dy]) => [x + dx, y + dy])
        : [];
      error =
        piece !== undefined
        && world.canDropPiece({ player: ui.viewer, hand: handIndex(tool), x, y, rot: ui.rot })
          !== null;

      // The piece is shown as the bridge it will be; where it cannot lie, as its shape in flat red.
      if (piece && drawPlanks(cells, rotateLinks(piece.piece, ui.rot), error)) {
        return;
      }
    } else if (tool.kind === 'build') {
      const def = world.def(tool.type);
      const anchor = anchorFor(def, x, y);
      const facing = hasFacing(def) ? { facing: ui.facing } : {};
      const why = world.canBuild({ player: ui.viewer, type: def.id, ...anchor, ...facing });

      // Just laid, the unit is not in hand again until its Unit Rate has passed: the original takes
      // its icon off the panel, so that nothing is under the cursor meanwhile.
      if (why === 'not ready') {
        preview.hide();
        return;
      }

      preview.show({
        def,
        player: ui.viewer,
        ...anchor,
        facing: facing.facing ?? 0,
        error: why,
      });
      drawEnergy();
      drawReach(def, anchor.x, anchor.y, ui.facing);

      if (givesEnergy(def)) {
        held = energySource(`hand:${def.id}`, def, anchor.x, anchor.y);
      }

      if (hasFacing(def)) {
        const [dx, dy] = DIRS[ui.facing]!;
        const aim = project(x + dx * AIM_DISTANCE + 1 / 2, y + dy * AIM_DISTANCE + 1 / 2);
        overlay.circle(aim.sx, aim.sy, AIM_RADIUS).fill(COLOR.invalid);
      }
    }

    const style = { color: error ? COLOR.invalid : COLOR.valid, alpha: GHOST_ALPHA };

    for (const [cx, cy] of cells) {
      overlay.poly(cellPoly(cx, cy)).fill(style);
    }

    if (tool.kind === 'piece') {
      drawEnds(x, y, handIndex(tool));
    }
  }

  /** Draw the cells of a piece with their Bridge frames, top row first; false if the frames are
   * not there to draw with. */
  function drawPlanks(cells: [number, number][], links: number[], error: boolean): boolean {
    const rows = cells
      .map((cell, i) => [cell, links[i]!] as const)
      .sort(([a], [b]) => a[1] - b[1] || a[0] - b[0]);

    for (const [[cx, cy], joins] of rows) {
      const texture = textures.get(`slot:bridge:${bridgeSlot(joins, 'whole', 1)}`);
      const spot = texture && hotSpots.get(texture);

      if (!texture || !spot) {
        return false;
      }

      const plank = planks.addChild(new Sprite(error ? shapeOf(texture) : texture));
      const { sx, sy } = project(cx, cy);
      plank.anchor.set(spot.x, spot.y);
      plank.position.set(sx + TW - 1, sy + PLANK_DROP);
      plank.tint = error ? COLOR.misfit : COLOR.plank;
    }

    return true;
  }

  /** Mark the open ends of the piece under the cursor: it attaches by these and nowhere else. */
  function drawEnds(x: number, y: number, hand: number): void {
    const piece = world.players.get(ui.viewer)!.hand[hand];

    if (!piece) {
      return;
    }

    for (const [cx, cy, dir] of pieceEnds(piece.piece, ui.rot)) {
      const [dx, dy] = DIRS[dir]!;
      const centreX = x + cx + CELL_HALF + dx * CELL_HALF;
      const centreY = y + cy + CELL_HALF + dy * CELL_HALF;
      // A bar across the edge the end points through.
      const w = dx ? END_DEPTH : END_WIDTH;
      const h = dx ? END_WIDTH : END_DEPTH;
      overlay.poly(rectPoly(centreX - w / 2, centreY - h / 2, w, h)).fill(COLOR.end);
    }
  }

  /** Where a unit reaches, measured as the simulation does: the hunting ground of an air base, as
   * a circle round its middle; for a shooter a square of its range from its centre cell, its arc,
   * or a straight line from the muzzle. The reach of Energy has its ring (energy-ring.ts). */
  function drawReach(def: Readonly<UnitDef>, x: number, y: number, facing: Facing): void {
    const middle = project(x + def.footX / 2, y + def.footY / 2);
    const hunt = huntRadius(def.id, (type) => world.def(type));

    if (hunt !== null) {
      overlay
        .ellipse(middle.sx, middle.sy, hunt * TW, hunt * TH)
        .stroke({ color: COLOR.reach, alpha: REACH_ALPHA, width: 1 });
    }

    if (!def.dps || !def.range) {
      return;
    }

    const cx = x + (def.footX >> 1);
    const cy = y + (def.footY >> 1);
    const style = { color: COLOR.reach, alpha: ENERGY_ALPHA, width: 1 };

    if (def.id === 'windarcher') {
      // The Crossbow's arc: 30° either side of the way it faces.
      const [ax, ay] = DIRS[facing]!;
      const reach = def.range;
      const spread = reach * ARC_TAN;
      const corner = (side: number) =>
        project(
          cx + CELL_HALF + ax * reach - ay * spread * side,
          cy + CELL_HALF + ay * reach + ax * spread * side,
        );
      const tip = project(cx + CELL_HALF, cy + CELL_HALF);
      const left = corner(-1);
      const right = corner(1);
      overlay.poly([tip.sx, tip.sy, left.sx, left.sy, right.sx, right.sy]).stroke(style);
      return;
    }

    if (def.group !== 'cannon') {
      overlay
        .poly(rectPoly(cx - def.range, cy - def.range, def.range * 2 + 1, def.range * 2 + 1))
        .stroke(style);
      return;
    }

    const [dx, dy] = DIRS[facing]!;
    const startX = lineStart(dx, x, def.footX, cx, def.range);
    const startY = lineStart(dy, y, def.footY, cy, def.range);
    overlay.poly(rectPoly(startX, startY, dx ? def.range : 1, dy ? def.range : 1)).stroke(style);
  }

  /** A Temple or a Generator with its top-left cell here, as the ring round it needs it. */
  function energySource(key: string, def: Readonly<UnitDef>, x: number, y: number): EnergySource {
    const { sx, sy } = project(x + def.footX / 2, y + def.footY / 2);
    return { key, x: sx, y: sy, fury: def.theme ?? '', temple: def.cls === 'Energy' };
  }

  /** The sources whose reach is shown: the one under the cursor and the one selected, anyone's.
   * One still going up has none yet. */
  function energySources(): EnergySource[] {
    const selected = ui.selected === null ? undefined : world.entities.get(ui.selected);
    const sources = held ? [held] : [];

    if (selected?.kind === 'building' && selected.rising === 0) {
      const def = world.def(selected.type);

      if (givesEnergy(def)) {
        sources.push(energySource(`unit:${selected.id}`, def, selected.x, selected.y));
      }
    }

    return sources;
  }

  /** The circles over which the player's Temple and Generators supply energy: ours, to see at a
   * glance where a unit in hand would have it. */
  function drawEnergy(): void {
    const rx = world.energyRange * TW;
    const ry = world.energyRange * TH;

    for (const building of world.buildingsOf(ui.viewer)) {
      const def = world.def(building.type);

      if (!givesEnergy(def)) {
        continue;
      }

      const centre = project(building.x + building.fx / 2, building.y + building.fy / 2);
      overlay
        .ellipse(centre.sx, centre.sy, rx, ry)
        .stroke({ color: COLOR.energy, alpha: ENERGY_ALPHA, width: 1 });
    }
  }

  function drawOverlay(): void {
    overlay.clear();
    drawGhost();

    if (ui.tool.kind === 'select' || ui.tool.kind === 'salvage') {
      const hovered = entityAt(world, ui.hover.x, ui.hover.y, ui.viewer);

      if (hovered && hovered.id !== ui.selected) {
        overlay.poly(footprint(hovered)).stroke({
          color: COLOR.hover,
          width: 1,
          alpha: GHOST_ALPHA,
        });
      }
    }

    const selected = ui.selected === null ? undefined : world.entities.get(ui.selected);

    if (!selected) {
      return;
    }

    if (selected.kind === 'building') {
      drawReach(world.def(selected.type), selected.x, selected.y, selected.facing);
    }

    if ('path' in selected) {
      for (const [px, py] of selected.path) {
        const { sx, sy } = project(px + 1 / 2, py + 1 / 2);
        overlay.circle(sx, sy, PATH_DOT).fill({ color: COLOR.path, alpha: GHOST_ALPHA });
      }
    }
  }

  return {
    setTool,
    drawOverlay,
    updateCamera,
    dropSelected() {
      if (ui.selected !== null) {
        submit({ t: 'dropCargo', player: ui.viewer, transport: ui.selected });
        voice(world.entities.get(ui.selected), 'drop');
      }
    },
    deliverSelected() {
      const t = ui.selected === null ? undefined : world.entities.get(ui.selected);

      if (t?.kind === 'transport' && t.carrying !== null) {
        submit({ t: 'capturePriest', player: ui.viewer, transport: t.id, target: t.carrying });
      }
    },
    castSelected() {
      if (ui.selected !== null) {
        submit({ t: 'castSpell', player: ui.viewer, transport: ui.selected });
      }
    },
    meltdownSelected() {
      if (ui.selected !== null) {
        submit({ t: 'meltdown', player: ui.viewer, target: ui.selected });
      }
    },
    salvageSelected() {
      salvage(ui.selected === null ? undefined : world.entities.get(ui.selected));
    },
    produceSelected(type: string) {
      if (ui.selected !== null) {
        submit({ t: 'produce', player: ui.viewer, workshop: ui.selected, type });
      }
    },
    upgradeSelected() {
      if (ui.selected !== null) {
        submit({ t: 'upgradeWorkshop', player: ui.viewer, workshop: ui.selected });
      }
    },
    dispose() {
      cancelCamera();
      clearTimeout(hold);
      abort.abort();
    },
  };
}
