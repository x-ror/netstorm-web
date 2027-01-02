import type { Container } from 'pixi.js';
import { cellAt, moveCamera, zoomAt } from '../render/camera.js';

const ZOOM_IN = 1.1;
const ZOOM_OUT = 0.9;
const PINCH_STEP = 1.3; // how far apart the fingers go for one zoom level
const DRAG_THRESHOLD = 6; // screen pixels a press may move and still count as a click
const LONG_PRESS = 500; // milliseconds a finger rests on a unit to open its menu

type Point = { x: number; y: number };

export interface PointerOptions {
  canvas: HTMLCanvasElement;
  camera: Container;
  signal: AbortSignal;
  /** Where what is in hand is held if this point of the screen is on it, else null. */
  grabbed: (x: number, y: number) => Point | null;
  /** The cursor, or the finger that drags what is in hand, has brought it over a cell. */
  hover: (cell: Point) => void;
  /** A left click, or a tap of a finger, on a point of the screen. */
  tap: (x: number, y: number, touch: boolean) => void;
  /** A right click, or a finger that rests on a point of the screen. */
  menu: (x: number, y: number) => void;
}

/** A button or a finger that is down. */
interface Press {
  id: number;
  button: number;
  x: number;
  y: number;
  /** Where the camera was then. */
  camera: Point;
  moved: boolean;
  /** The finger came down on what is in hand and drags it, not the map: from the cell it was held
   * over, and the cell under the finger then. */
  drags: { held: Point; from: Point } | null;
}

/** Mouse, pen and touch on the map: clicks and taps are told of, while drags and pinches move the
 * camera. */
export class Pointer {
  private readonly down = new Map<number, Point>();
  private press: Press | null = null;
  /** Two fingers on the map: how far apart they were at the last zoom level, and the point between
   * them, with where the camera was then. */
  private pinch: { spread: number; middle: Point; camera: Point } | null = null;
  private rest: ReturnType<typeof setTimeout> | undefined;
  /** Where the cursor is, if there is one over the map. */
  private cursor: Point | undefined;

  constructor(private readonly options: PointerOptions) {
    const { canvas, signal } = options;
    canvas.addEventListener('contextmenu', (ev) => ev.preventDefault(), { signal });
    canvas.addEventListener('pointerdown', (ev) => this.begin(ev), { signal });
    canvas.addEventListener('wheel', (ev) => this.wheel(ev), { signal, passive: false });
    canvas.addEventListener('pointerleave', () => this.leave(), { signal });
    window.addEventListener('pointermove', (ev) => this.move(ev), { signal });
    window.addEventListener('pointerup', (ev) => this.release(ev), { signal });
    window.addEventListener('pointercancel', (ev) => this.release(ev), { signal });
  }

  /** The map may have moved under a cursor that stands still. */
  follow(): void {
    if (this.cursor) {
      this.options.hover(this.cellAt(this.cursor.x, this.cursor.y));
    }
  }

  dispose(): void {
    clearTimeout(this.rest);
  }

  private cellAt(x: number, y: number): Point {
    return cellAt(this.options.camera, x, y);
  }

  private begin(ev: PointerEvent): void {
    const { camera, grabbed, menu } = this.options;
    const [x, y] = [ev.clientX, ev.clientY];
    const touch = ev.pointerType === 'touch';
    this.down.set(ev.pointerId, { x, y });
    clearTimeout(this.rest);

    // A third finger, or a palm, changes nothing.
    if (this.down.size > 1) {
      this.press = null;
      this.pinch ??= this.hold();
      return;
    }

    const held = touch ? grabbed(x, y) : null;
    const press: Press = {
      id: ev.pointerId,
      button: ev.button,
      x,
      y,
      camera: { x: camera.x, y: camera.y },
      moved: false,
      drags: held && { held, from: this.cellAt(x, y) },
    };
    this.press = press;

    // A finger may rest on what is in hand before it drags it.
    if (touch && !held) {
      this.rest = setTimeout(() => {
        if (this.press === press && !press.moved) {
          this.press = null; // the finger lifting later is not a tap
          menu(x, y);
        }
      }, LONG_PRESS);
    }
  }

  private move(ev: PointerEvent): void {
    const { canvas, hover } = this.options;
    const at = { x: ev.clientX, y: ev.clientY };
    const touch = ev.pointerType === 'touch';

    if (this.down.has(ev.pointerId)) {
      this.down.set(ev.pointerId, at);
    }

    if (ev.target === canvas) {
      this.cursor = touch ? undefined : at;
    }

    if (this.pinch) {
      if (this.down.has(ev.pointerId)) {
        this.carry(this.pinch);
      }

      return;
    }

    if (this.press?.id === ev.pointerId) {
      this.drag(this.press, at, touch);
    }

    // A finger on the way over the map is no cursor.
    if (ev.target === canvas && !touch) {
      hover(this.cellAt(at.x, at.y));
    }
  }

  private drag(press: Press, at: Point, touch: boolean): void {
    const dx = at.x - press.x;
    const dy = at.y - press.y;
    press.moved ||= Math.hypot(dx, dy) > DRAG_THRESHOLD;

    if (!press.moved) {
      return;
    }

    if (press.drags) {
      const { held, from } = press.drags;
      const cell = this.cellAt(at.x, at.y);
      this.options.hover({ x: held.x + cell.x - from.x, y: held.y + cell.y - from.y });
    } else if (press.button !== 0 || touch) {
      // The left mouse button keeps clicking; other buttons and a finger drag the camera.
      moveCamera(this.options.camera, press.camera.x + dx, press.camera.y + dy);
    }
  }

  private release(ev: PointerEvent): void {
    this.down.delete(ev.pointerId);

    if (this.pinch) {
      this.pinch = this.down.size > 1 ? this.hold() : null;
      this.goOn();
      return;
    }

    const { press } = this;

    if (press?.id !== ev.pointerId) {
      return;
    }

    clearTimeout(this.rest);
    this.press = null;

    if (press.moved || ev.type !== 'pointerup') {
      return;
    }

    if (press.button === 0) {
      this.options.tap(ev.clientX, ev.clientY, ev.pointerType === 'touch');
    } else if (press.button === 2) {
      this.options.menu(ev.clientX, ev.clientY);
    }
  }

  private leave(): void {
    this.cursor = undefined;
  }

  private wheel(ev: WheelEvent): void {
    ev.preventDefault();
    const { camera } = this.options;
    zoomAt(camera, ev.clientX, ev.clientY, ev.deltaY < 0 ? ZOOM_IN : ZOOM_OUT);
  }

  /** One finger of two was lifted: the other drags the map on from where it is, and is no tap. */
  private goOn(): void {
    const [left] = this.down;

    if (this.down.size === 1 && left) {
      const [id, { x, y }] = left;
      const { camera } = this.options;
      const at = { x: camera.x, y: camera.y };
      this.press = { id, button: 0, x, y, camera: at, moved: true, drags: null };
    }
  }

  /** The first two fingers as they are now. */
  private hold(): NonNullable<Pointer['pinch']> {
    const [a, b] = [...this.down.values()] as [Point, Point];
    const { camera } = this.options;
    return {
      spread: Math.hypot(a.x - b.x, a.y - b.y),
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      camera: { x: camera.x, y: camera.y },
    };
  }

  /** Two fingers carry the map along. The zoom goes by levels: a step each time they have moved far
   * enough apart or together. */
  private carry(from: NonNullable<Pointer['pinch']>): void {
    const { camera } = this.options;
    const { spread, middle } = this.hold();
    moveCamera(
      camera,
      from.camera.x + middle.x - from.middle.x,
      from.camera.y + middle.y - from.middle.y,
    );
    const ratio = spread / (from.spread || spread || 1);

    if (ratio > PINCH_STEP || ratio < 1 / PINCH_STEP) {
      zoomAt(camera, middle.x, middle.y, ratio);
      this.pinch = this.hold();
    }
  }
}
