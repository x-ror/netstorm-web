import type { Container } from 'pixi.js';
import { moveCamera } from '../render/camera.js';

const PAN_SPEED = 480; // CSS pixels per second, independent of OS key repeat
const CAMERA_MAX_DELTA = 100; // do not replay a stalled navigation gesture
const MS_PER_SECOND = 1000;
const PAN: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [1, 0],
  ArrowRight: [-1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};

/** Moves the camera while the arrow keys are down. */
export class CameraKeys {
  private readonly down = new Set<string>();
  /** Where the camera is on its way, in fractions of a pixel, and where it was last put. */
  private motion: { x: number; y: number };
  private displayed: { x: number; y: number };

  constructor(
    private readonly camera: Container,
    signal: AbortSignal,
  ) {
    this.motion = { x: camera.x, y: camera.y };
    this.displayed = { ...this.motion };
    const cancel = () => this.cancel();
    window.addEventListener('keyup', (ev) => this.down.delete(ev.key), { signal });
    window.addEventListener('blur', cancel, { signal });
    document.addEventListener('visibilitychange', cancel, { signal });
  }

  /** A key has gone down; false if it does not move the camera. */
  press(key: string): boolean {
    if (!PAN[key]) {
      return false;
    }

    this.down.add(key);
    return true;
  }

  cancel(): void {
    this.down.clear();
    this.motion = { x: this.camera.x, y: this.camera.y };
  }

  advance(ms: number): void {
    const { camera, displayed } = this;

    // A drag, minimap target or cursor-centred zoom takes precedence immediately.
    if (camera.x !== displayed.x || camera.y !== displayed.y) {
      this.motion = { x: camera.x, y: camera.y };
    }

    if (this.down.size && Number.isFinite(ms)) {
      let dx = 0;
      let dy = 0;

      for (const key of this.down) {
        const direction = PAN[key]!;
        dx += direction[0];
        dy += direction[1];
      }

      const length = Math.max(1, Math.hypot(dx, dy));
      const travel = (PAN_SPEED * Math.max(0, Math.min(CAMERA_MAX_DELTA, ms))) / MS_PER_SECOND;
      this.motion.x += (dx * travel) / length;
      this.motion.y += (dy * travel) / length;
      moveCamera(camera, this.motion.x, this.motion.y);
    }

    this.displayed = { x: camera.x, y: camera.y };
  }
}
