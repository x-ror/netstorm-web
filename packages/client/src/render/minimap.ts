import type { Container } from 'pixi.js';
import { H, Terrain, W, type WorldView } from '@netstorm/sim';
import { project, TH, TW } from './projection.js';
import { centerOnScreenPoint, viewCorners } from './camera.js';
import { bridgeHiddenFrom, hiddenFrom } from './presentation.js';
import { colourOf, MAP_COLOURS, SIDE_COLOURS } from './owner-colours.js';

/** Minimap pixels per screen pixel of the map at 1×. */
const SCALE = 0.05;
const RGBA = 4;
const OPAQUE = 255;
const DOT = 2;
/** Land of nobody and geysers, as the original has them. */
const NEUTRAL = 0x3f5828;
const GEYSER = '#a0972b';
const VIEW = '#ffffff';
const SKY = [0, 0, 0, 0] as const;
const BYTE = 8;
const BYTE_MASK = 0xff;

/** An opaque colour as the RGBA bytes of an ImageData pixel. */
function rgba(hex: number): number[] {
  return [hex >> (BYTE * 2), hex >> BYTE, hex].map((c) => c & BYTE_MASK).concat(OPAQUE);
}

const NOBODY = rgba(NEUTRAL);
const PIXELS = SIDE_COLOURS.map((colour) => rgba(MAP_COLOURS[colour]));

/** What a side's land, bridges and units are on the minimap. */
const pixelOf = (owner: number) => PIXELS[SIDE_COLOURS.indexOf(colourOf(owner))]!;
const dotOf = (owner: number) =>
  `rgb(${pixelOf(owner)
    .slice(0, RGBA - 1)
    .join(' ')})`;

/** The whole map in the same projection, scaled down: land, bridges and units in the colour of their
 * owner. A click or drag moves the camera. */
export function createMinimap(
  canvas: HTMLCanvasElement,
  world: WorldView,
  /** The side looked through. */
  viewer: () => number,
  camera: Container,
) {
  // The map's isometric extent: x - y spans ±W cells, x + y spans 0..W + H cells.
  canvas.width = Math.ceil(project(W, H).sx * SCALE);
  canvas.height = Math.ceil(project(W, H).sy * SCALE);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const cells = document.createElement('canvas');
  cells.width = W;
  cells.height = H;
  const cellCtx = cells.getContext('2d')!;
  const image = cellCtx.createImageData(W, H);
  const abort = new AbortController();
  let terrainRevision = -1;

  const toMinimap = (sx: number, sy: number): [number, number] => [sx * SCALE, sy * SCALE];

  function paintCells(): void {
    for (let i = 0; i < W * H; i++) {
      const terrain = world.terrain[i]!;
      const owner = world.owner[i]!;
      const land = owner ? pixelOf(owner) : NOBODY;
      const open =
        terrain === Terrain.Sky
        || terrain === Terrain.EdgeFarm
        || bridgeHiddenFrom(world, i, viewer());
      image.data.set(open ? SKY : land, i * RGBA);
    }

    cellCtx.putImageData(image, 0, 0);
  }

  function draw(): void {
    if (terrainRevision !== world.terrainRevision) {
      terrainRevision = world.terrainRevision;
      paintCells();
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // One map cell is TW × TH screen pixels.
    ctx.setTransform(TW * SCALE, 0, 0, TH * SCALE, 0, 0);
    ctx.drawImage(cells, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    for (const entity of world.entities.values()) {
      if (entity.kind === 'crystal' || hiddenFrom(entity, viewer())) {
        continue;
      }

      const { sx, sy } = project(entity.x, entity.y);
      const [mx, my] = toMinimap(sx, sy);
      ctx.fillStyle = 'owner' in entity ? dotOf(entity.owner) : GEYSER;
      ctx.fillRect(Math.round(mx) - 1, Math.round(my) - 1, DOT, DOT);
    }

    ctx.strokeStyle = VIEW;
    ctx.lineWidth = 1;
    ctx.beginPath();

    for (const [sx, sy] of viewCorners(camera)) {
      ctx.lineTo(...toMinimap(sx, sy));
    }

    ctx.closePath();
    ctx.stroke();
  }

  let dragging = false;
  const jump = (ev: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const mx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
    const my = ((ev.clientY - rect.top) / rect.height) * canvas.height;
    centerOnScreenPoint(camera, mx / SCALE, my / SCALE);
    draw();
  };
  canvas.addEventListener(
    'pointerdown',
    (ev) => {
      dragging = true;
      canvas.setPointerCapture(ev.pointerId);
      jump(ev);
    },
    { signal: abort.signal },
  );
  canvas.addEventListener(
    'pointermove',
    (ev) => {
      if (dragging) {
        jump(ev);
      }
    },
    { signal: abort.signal },
  );
  canvas.addEventListener(
    'pointerup',
    () => {
      dragging = false;
    },
    { signal: abort.signal },
  );

  return {
    draw,
    /** Paint the map anew, as for another side's eyes. */
    repaint() {
      terrainRevision = -1;
      draw();
    },
    dispose() {
      abort.abort();
    },
  };
}
