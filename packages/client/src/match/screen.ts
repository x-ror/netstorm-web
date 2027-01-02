import { Application, Assets, Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { loudness, sideOf, type Sounds } from '../audio/sound.js';
import { moveCamera, snapZoom } from '../render/camera.js';
import { ZOOM } from '../render/projection.js';

/** How much lighter a far-off thunder makes the sky, of the whole range of a colour, and the time it
 * takes to fade back: 64 of 255 in 64 steps, as with 256 colours (FUN_0048c980). */
const SKY_FLASH = 0.25;
const SKY_FLASH_MS = 500;
/** The shorter side of a phone's screen is no longer than this: the battle opens from further off,
 * or an Altar would fill it. */
const PHONE = 520;

/** The canvas of a match: the sky, and over it the map under the camera, layer on layer. Sounds are
 * heard from where they are on it. */
export async function openScreen(sounds: Sounds) {
  const app = new Application();
  await app.init({
    preference: 'webgl',
    background: '#0b1020',
    resizeTo: window,
    antialias: false,
    // Draw at the screen's own pixels, and put every picture on whole ones: with the zoom levels
    // of camera.ts each pixel of the original is a whole square of screen pixels.
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
    roundPixels: true,
  });
  document.body.prepend(app.canvas);
  // The clouds of the Pyrosphere: a 512-pixel tile taken off the original's screen (the picture is
  // in the part of its archive not yet read). It stays put when the map is scrolled, as there; the
  // original also lets it drift slowly, which is not done (`?`).
  const sky = new TilingSprite({ width: app.screen.width, height: app.screen.height });
  app.stage.addChild(sky);

  // Without its picture the sky stays the plain background.
  try {
    sky.texture = await Assets.load<Texture>('sprites/sky.webp');
    sky.texture.source.scaleMode = 'nearest';
  } catch {
    sky.visible = false;
  }

  // With a far-off thunder the colours of the sky alone grow lighter and fade back.
  const flash = new Sprite({ texture: Texture.WHITE, blendMode: 'add', alpha: 0 });
  app.stage.addChild(flash);

  // What moves with the camera is moved on the graphics card.
  const camera = new Container({ isRenderGroup: true });
  const phone = Math.min(window.innerWidth, window.innerHeight) <= PHONE;
  camera.scale.set(snapZoom(phone ? ZOOM / 2 : ZOOM));
  app.stage.addChild(camera);
  /** What is drawn of the map, from the bottom up. */
  const layers = {
    terrain: new Graphics(),
    // Tens of thousands of tiles that seldom change, and the units, which change all the time: apart,
    // so that a unit that moves does not have PixiJS go over every tile again.
    ground: new Container({ isRenderGroup: true }),
    entities: new Container({ isRenderGroup: true }),
    bars: new Container(),
    ghost: new Container(),
    overlay: new Graphics(),
  };
  camera.addChild(...Object.values(layers));

  // A sound is as loud as its place is near the middle of the screen, measured on the map.
  sounds.heard = (at) => {
    const half = {
      x: window.innerWidth / 2 / camera.scale.x,
      y: window.innerHeight / 2 / camera.scale.y,
    };
    return loudness(
      {
        x: at.x + camera.x / camera.scale.x - half.x,
        y: at.y + camera.y / camera.scale.y - half.y,
      },
      half,
    );
  };
  // And it comes from the side of the screen it is on.
  sounds.side = (at) =>
    sideOf(at.x * camera.scale.x + camera.x - window.innerWidth / 2, window.innerWidth / 2);
  sounds.thundered = () => {
    flash.alpha = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SKY_FLASH;
  };

  // A phone turned on its side, or a window drawn larger, goes on looking at the same place.
  let size = { width: window.innerWidth, height: window.innerHeight };
  const resized = () => {
    const { innerWidth: width, innerHeight: height } = window;
    moveCamera(camera, camera.x + (width - size.width) / 2, camera.y + (height - size.height) / 2);
    size = { width, height };
  };
  window.addEventListener('resize', resized);

  return {
    app,
    camera,
    layers,
    /** `ms` later: the sky fills the window and what lit it fades. */
    advance(ms: number): void {
      sky.setSize(app.screen.width, app.screen.height);
      sky.tileScale.set(camera.scale.x);
      flash.setSize(app.screen.width, app.screen.height);
      flash.alpha = Math.max(0, flash.alpha - (SKY_FLASH * ms) / SKY_FLASH_MS);
      flash.visible = flash.alpha > 0;
    },
    close(): void {
      sounds.thundered = () => {};
      window.removeEventListener('resize', resized);
      app.destroy(true, { children: true });
    },
  };
}
