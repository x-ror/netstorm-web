import {
  ALTAR,
  ICE_TOWER,
  FixedStepClock,
  aiMove,
  DIFFICULTY,
  GIFT_RANK,
  GIFT_UPGRADE,
  RUNES,
  ReplayRecorder,
  TPS,
  playReplay,
  sacrificing,
  type Building,
  type Command,
  type DefTable,
  type Entity,
  type Event as SimEvent,
} from '@netstorm/sim';
import { Application, Assets, Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { HASH_EVERY, Lockstep, MAX_ORDERS, REPORT_EVERY, type Refusal } from '@netstorm/net';
import {
  DEFAULT_AI_DELAY,
  type Encyclopedia,
  type Maps,
  type Mission,
  type MissionButton,
  type MissionPage,
} from '../game/game-data.js';
import { normalizeOptions, opponentOf, type MatchOptions } from '../game/options.js';
import { createMatchWorld, createNetWorld, ME, outcome } from '../game/setup.js';
import { saveTicket, type Heard, type NetBattle } from './net.js';
import { loadProfile, saveProfile } from '../game/profile.js';
import { hiddenFrom } from '../render/presentation.js';
import { markDone } from '../game/campaign.js';
import { nextEvent } from '../game/mission-events.js';
import { createWorldRenderer } from '../render/renderer.js';
import { createControls } from '../input/controls.js';
import { createHotkeys, grantedBy, hotkeyOf, keyList, knowledgeTable } from '../input/hotkeys.js';
import { knowledgeCard, priestBuilds } from '../ui/hud-model.js';
import { createHud } from '../ui/hud.js';
import { paintSides, type Atlas } from '../render/assets.js';
import { colourOf, sideName } from '../render/owner-colours.js';
import { loudness, sideOf, type Sounds, unitSound } from '../audio/sound.js';
import { Tutorial } from '../game/tutorial.js';
import { createMinimap } from '../render/minimap.js';
import { describeEvent } from '../ui/messages.js';
import { m } from '../paraglide/messages.js';
import { cellAt, centerOn, snapZoom, zoomAt } from '../render/camera.js';
import { createAlarm } from '../audio/alarm.js';
import { project, ZOOM } from '../render/projection.js';
import { createUiState, type Tool } from '../input/ui-state.js';
import { PerformanceMonitor } from './perf.js';
import { AiSchedule } from './ai-schedule.js';
import type { AiReply, AiRequest } from './ai-worker.js';

const HUD_REFRESH_TICKS = 5;
/** Turns of a shared battle still to be played at which the player is told he is behind. */
const FAR_BEHIND = 10;
/** And at which they are played unseen, as fast as they go: only one who comes back has so many. */
const RUSH_ABOVE = 50;
/** Milliseconds of that at once, between which the page answers. */
const RUSH_MS = 40;
const PERCENT = 100;
const MS_PER_SECOND = 1000;
/** The gift window of a Sacrifice closes by itself after this, keeping the gift chosen. */
const GIFT_SECONDS = 15;
const HALF_CELL = 0.5;
/** What the Priest calls at each rune (the table at 0x5fc89c). */
const RUNE_CALLS = ['forwind2', 'forsun2', 'forrain2', 'forthunder2', 'forstorm2'] as const;
/** How much lighter a far-off thunder makes the sky, of the whole range of a colour, and the time it
 * takes to fade back: 64 of 255 in 64 steps, as with 256 colours (FUN_0048c980). */
const SKY_FLASH = 0.25;
const SKY_FLASH_MS = 500;
/** The four Fury tracks of the battle music, in the order they follow each other. */
const FURY_TRACKS = ['wind22', 'rain22', 'thu22', 'sun22'] as const;
/** Seconds after the last rune that the Furies are heard (dais.cpp, FUN_004558e0). */
const UPGRADE_CRY = 1.5;
const SACRIFICE_CRY = 4;
const SACRIFICE_THUNDER = 2.8;
/** The Altar crackles on 12 of 100 steps of the 0.12 s of its Sacrifice (FUN_00455fd0), which is one
 * tick in ten. */
const CRACKLE_CHANCE = 0.1;
/** Seconds from the lightning that brings a Spell to its own sound (carrier.cpp, 0x42b91d). */
const SPELL_HEARD = 1.5;
/** Seconds from an Altar's blast to the page of the battle's end: the original clears the Altar's
 * site 3 s later (FUN_00455fd0), and in the recorded mission the page came then. */
const AFTERMATH_SECONDS = 3;

/** The middle of a map cell, in the pixels the map is drawn in: where its sound is made. */
function cellMiddle(cell: { x: number; y: number }): { x: number; y: number } {
  const { sx, sy } = project(cell.x + HALF_CELL, cell.y + HALF_CELL);
  return { x: sx, y: sy };
}

/** Ticks between asking the computer for a move and applying it: a second, so that the move is
 * worked out off the main thread meanwhile and no frame waits for it. */
const AI_LEAD = TPS;
/** Lines of the computer's reasons kept for copying; the oldest go first (about an hour of a
 * match of two sides at the hardest level). */
const AI_LOG_LINES = 200_000;

export interface GameData {
  defs: DefTable;
  maps: Maps;
  missions: Mission[];
  textures: Map<string, Texture>;
  /** Where each texture lies in the atlas files, for pictures drawn outside the canvas. */
  atlas: Atlas;
  /** What is told of each unit, in the language chosen. */
  encyclopedia: Encyclopedia;
  sounds: Sounds;
  /** Where each unit's pictures hang in its footprint (game-data.ts `hotFeet`). */
  hotFeet: ReadonlyMap<string, readonly [number, number]>;
  /** Types that burn below half their hit points (burning.ts `burners`). */
  burning: ReadonlySet<string>;
  /** The player has won something that is his for good: a mission, or what the Furies gave. */
  onprogress?(): void;
}

/** Play one match, `net` with the people the server has brought together for it. Resolves when the
 * player leaves it for the menu. */
export async function runMatch(
  root: HTMLElement,
  data: GameData,
  options: MatchOptions,
  net?: NetBattle,
) {
  const world = net
    ? createNetWorld(data.defs, net.seats, net.settings)
    : createMatchWorld(data.defs, data.maps, data.missions, options);
  /** The side the player plays. */
  const me = net?.you ?? ME;
  // A skirmish borrows the map's geysers alone: no script, no goals, no orders for the computer.
  const mission =
    options.mode === 'mission' && !net
      ? data.missions.find((entry) => entry.id === options.mission)
      : undefined;
  const match = new ReplayRecorder(world);
  const view = match.view();
  const lesson = mission?.tutorial;
  const tutorial = lesson && new Tutorial(lesson.number, lesson.allowed, view, me);
  const commands: Command[] = [];
  const ui = createUiState(me);
  ui.online = net !== undefined;
  // What the script gives later he has from the start, out of sight until its page comes up.
  const given = mission?.sides[me]?.tech ?? [];
  const withheld = new Set(grantedBy(mission).filter((type) => !given.includes(type)));
  ui.denied = tutorial?.denied ?? withheld;
  // Watching, the computer plays every side and the screen only looks on, through one side's
  // eyes at a time.
  const opponent = opponentOf(options);
  ui.watching = !net && opponent === 'watch';
  ui.muted = data.sounds.muted; // the choice outlives a match
  // A sound is as loud as its place is near the middle of the screen, measured on the map.
  data.sounds.heard = (at) => {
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
  data.sounds.side = (at) =>
    sideOf(at.x * camera.scale.x + camera.x - window.innerWidth / 2, window.innerWidth / 2);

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
    sky.texture = await Assets.load<Texture>('sprites/sky.png');
    sky.texture.source.scaleMode = 'nearest';
  } catch {
    sky.visible = false;
  }

  // With a far-off thunder the colours of the sky alone grow lighter and fade back.
  const flash = new Sprite({ texture: Texture.WHITE, blendMode: 'add', alpha: 0 });
  app.stage.addChild(flash);

  const camera = new Container();
  camera.scale.set(snapZoom(ZOOM));
  app.stage.addChild(camera);
  const terrainG = new Graphics();
  const ground = new Container();
  const entityLayer = new Container();
  const bars = new Container();
  const overlay = new Graphics();
  const ghost = new Container();
  camera.addChild(terrainG, ground, entityLayer, bars, ghost, overlay);
  // `?perf=1`: time the match; read the numbers with `ns.perf()` (docs/architecture.md).
  const perf =
    new URLSearchParams(location.search).get('perf') === '1'
      ? new PerformanceMonitor(world, app.renderer)
      : undefined;
  paintSides(data.atlas, data.textures, [...world.players.keys()].map(colourOf));
  const renderer = createWorldRenderer({
    world: view,
    viewer: () => ui.viewer,
    layers: { terrain: terrainG, ground, entities: entityLayer, bars },
    textures: data.textures,
    sounds: data.sounds,
    hotFeet: data.hotFeet,
    burning: data.burning,
    selected: () => ui.selected,
    look: ui,
  });

  root.hidden = false;
  let leave: ((next?: string) => void) | undefined;
  /** Resolved when the match is left, with the mission to go straight on to, if any. */
  const left = new Promise<string | undefined>((resolve) => {
    leave = resolve;
  });
  const clock = new FixedStepClock(TPS);
  // Every other side is played by the computer, each at the pace and with the orders its mission
  // gives it. Its moves are commands like the player's, so the replay records them.
  // A skirmish plays at the level chosen; a mission at the pace its file sets. Each side keeps
  // its memory between moves here, outside the world: the replay records only the commands.
  /** Why the computer did what it did, each move of each side it plays, oldest first. */
  const aiLog: string[] = [];
  const explain = (line: string) => {
    aiLog.push(line);

    if (aiLog.length > AI_LOG_LINES) {
      aiLog.shift();
    }
  };
  // Watching, the computer plays the player's side too.
  // A tutorial has nobody to play its other side.
  const computer = (player: number) =>
    net
      ? world.players.get(player)?.ai === true
      : !mission?.tutorial
        && !mission?.sides[player]?.off
        && (ui.watching || (opponent === 'ai' && player !== me));
  // Every player of a shared battle works the computers' moves out for himself, all from the same
  // world, options and seed, so they come out the same and nobody has to send them.
  const { difficulty, seed } = net ? normalizeOptions(net.settings, []) : options;
  // The move is worked out in a worker from the world as it stands and applied AI_LEAD ticks
  // later, so the frame never waits for it; a tick whose moves are late waits instead.
  const schedule = new AiSchedule(AI_LEAD);
  /** The tick each side of a mission is to be asked on next. */
  const wakes = new Map<number, number>();
  /** Each side thinks in a worker of its own, all at once: a battle come back to is played anew as
   * fast as they can. */
  const thinkers = new Map<number, Worker>();

  for (const player of [...world.players.keys()].filter(computer)) {
    const thinker = new Worker(new URL('./ai-worker.ts', import.meta.url), { type: 'module' });
    thinker.addEventListener('message', ({ data: reply }: MessageEvent<AiReply>) => {
      schedule.deliver(reply.due, reply.player, reply.commands);
      // It is not asked again before this move is in the world.
      wakes.set(reply.player, Math.max(reply.wakeAt, reply.due + 1));
      reply.lines.forEach(explain);
      perf?.record('ai', reply.ms);
      catchUp();
    });
    thinkers.set(player, thinker);
  }

  /** Whether a side is to be asked for a move on this tick. A side of a mission keeps its own clock,
   * as the original's does; the sides of a skirmish take turns on successive ticks, so that no
   * frame carries every move. */
  const isDue = (player: number) => {
    if (mission) {
      return world.tick >= (wakes.get(player) ?? player);
    }

    const every = Math.max(1, Math.round(DIFFICULTY[difficulty].moveSeconds * TPS));
    return (world.tick - player) % every === 0;
  };
  /** Ask for the moves of the sides whose turn it is on this tick. */
  const requestAi = () => {
    for (const player of world.players.keys()) {
      const side = mission?.sides[player];
      const between = side?.delay ?? mission?.aiDelay ?? DEFAULT_AI_DELAY;
      const thinker = thinkers.get(player);

      if (thinker && isDue(player)) {
        const request: AiRequest = {
          due: schedule.request(world.tick, player),
          world: world.handoff(),
          // The rank chosen is for a skirmish; a mission sets its own sides up, and they play as
          // the original's do.
          options: mission
            ? { ...side?.ai, player, original: true, between }
            : { player, difficulty },
          seed,
        };
        wakes.set(player, Infinity);
        thinker.postMessage(request);
      }
    }
  };
  /** Time while paused or hidden does not pile up as ticks to catch up on. */
  const resetClock = () => {
    renderer.resetTime();
    clock.reset();
  };
  const togglePause = () => {
    // Nobody stops a battle others are fighting too.
    if (ui.online) {
      return;
    }

    ui.paused = !ui.paused;
    resetClock();
    hud.render();
  };
  /** Look through another side's eyes: its colours, panels, sounds and log, at its Priest. */
  const lookThrough = (player: number) => {
    if (!ui.watching || player === ui.viewer || !world.players.has(player)) {
      return;
    }

    ui.viewer = player;
    ui.selected = null;
    renderer.repaint();
    minimap.repaint();
    const priest = world.priestOf(player);

    if (priest) {
      centerOn(camera, priest.x, priest.y);
    }

    hud.render();
    controls.drawOverlay();
  };
  const nextViewer = () => {
    const sides = [...world.players.keys()];
    lookThrough(sides[(sides.indexOf(ui.viewer) + 1) % sides.length]!);
  };
  /** Put the reasons on the clipboard with how the match was set up, or into a file when the
   * browser keeps the clipboard closed. */
  const copyAiLog = async () => {
    const text = [
      `NetStorm Web, AI log. Match: ${JSON.stringify(net?.settings ?? options)}`,
      ...aiLog,
    ].join('\n');
    let said: string;

    try {
      await navigator.clipboard.writeText(text);
      said = m.ai_log_copied({ lines: aiLog.length });
    } catch {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      link.download = `netstorm-ai-${seed}-${world.tick}.txt`;
      link.click();
      URL.revokeObjectURL(link.href);
      said = m.ai_log_saved();
    }

    hud.log([{ id: logId++, time: formatTime(world.tick), text: said, tone: 'info' }]);
  };
  const setTool = (tool: Tool) => {
    const storm = world.players.get(ui.viewer)?.storm ?? 0;

    if (tool.kind === 'build') {
      hotkeys.picked(tool.type);

      if (storm < world.def(tool.type).cost) {
        hud.blink();
      }
    }

    controls.setTool(tool);
  };
  const toggleCard = (card: 'knowledge' | 'keys') =>
    hud.toggleCard(
      card === 'keys'
        ? { kind: 'keys', rows: keyList() }
        : knowledgeCard(view, ui.viewer, ui.denied),
    );
  const hud = createHud(
    root,
    view,
    ui,
    {
      setTool,
      turn: () => controls.turn(),
      lay: () => controls.lay(),
      cancel: () => controls.cancel(),
      togglePause,
      toggleSound: () => {
        ui.muted = !ui.muted;
        data.sounds.muted = ui.muted;
        data.sounds.ambience(true); // start the wind again, or still it
        hud.render();
      },
      salvageSelected: () => controls.salvageSelected(),
      produceSelected: (type) => controls.produceSelected(type),
      upgradeSelected: () => controls.upgradeSelected(),
      meltdownSelected: () => controls.meltdownSelected(),
      sendStorm: (to, amount) => controls.sendStorm(to, amount),
      alliance: (to, wish) => controls.alliance(to, wish),
      castSelected: () => controls.castSelected(),
      gift: (gift) => {
        if (ui.gift) {
          commands.push({ t: 'altarGift', player: ui.viewer, altar: ui.gift.altar, gift });
          ui.gift = null;
          hud.render();
        }
      },
      giftSelected: (gift) => {
        if (ui.selected !== null) {
          commands.push({ t: 'altarGift', player: ui.viewer, altar: ui.selected, gift });
        }
      },
      pray: (spell) => void commands.push({ t: 'pray', player: ui.viewer, spell }),
      dropSelected: () => controls.dropSelected(),
      deliverSelected: () => controls.deliverSelected(),
      view: lookThrough,
      keys: () => toggleCard('keys'),
      copyAiLog: () => void copyAiLog(),
      page: (button) => press(shown[button]),
      // In a mission the menu holds what the original's does there (FUN_00506820): the objectives
      // again, the mission from the start, and leaving it; in a skirmish a Draw and leaving.
      exit: () => {
        if (mission) {
          show('', missionMenu());
        } else if (ended || ui.watching) {
          leave?.();
        } else {
          show('', battleMenu());
        }
      },
    },
    data.atlas,
    data.encyclopedia,
    [...world.players.keys()].some(computer),
  );
  const controls = createControls({
    world: view,
    ui,
    app,
    camera,
    overlay,
    ghost,
    textures: data.textures,
    hotFeet: data.hotFeet,
    submit: (command) => commands.push(command),
    sounds: data.sounds,
    nextViewer,
    changed: () => hud.render(),
    picked: (id) => renderer.flash(id),
    spotOf: (id) => renderer.spotOf(id),
    togglePause,
    allows: (what) => {
      const page = refusal(what);

      if (page) {
        show('', page);
      }

      return !page;
    },
    context: (x, y) => hud.context(x, y),
  });
  const hotkeys = createHotkeys({
    world: view,
    ui,
    setTool,
    priestBuilds: () => priestBuilds(view, ui.viewer, ui.denied).map((def) => def.id),
    goTo: (x, y) => centerOn(camera, x, y),
    selected: () => {
      if (ui.selected !== null) {
        renderer.flash(ui.selected);
      }

      hud.render();
      controls.drawOverlay();
    },
    repaint: () => renderer.repaint(),
    togglePause,
    toggleCard,
  });
  const minimapCanvas = document.createElement('canvas');
  minimapCanvas.id = 'minimap';
  root.append(minimapCanvas);
  const minimap = createMinimap(minimapCanvas, view, () => ui.viewer, camera);

  const pending: SimEvent[] = [];

  /** Take the tick's events: effects play at once, the log is written with the next HUD refresh. */
  /** The events of the mission's script raised so far, and the next of its timed pages. */
  const raised = new Set<string>();
  let timedAt = 0;

  /** The sound of an event of the battle. Spells and transports sound as their .type files say;
   * the rest are matched to the events by the names of the original's sound files (ours). */
  /**
   * The battle's music, as the original plays it (FUN_00480850, FUN_00480790 of netstorm.game): one
   * of the four Fury tracks to start with, at random, then round them in turn, Wind, Rain, Thunder,
   * Sun; when a track ends while the player's Altar is at a Sacrifice, sacrifice.mus.
   */
  function playFury(at: number): void {
    data.sounds.music(FURY_TRACKS[at]!, false, () => {
      if (ended) {
        return;
      }

      if (warding()) {
        data.sounds.music('sacrifice', false, () => playFury((at + 1) % FURY_TRACKS.length));
      } else {
        playFury((at + 1) % FURY_TRACKS.length);
      }
    });
  }

  /** The Altar a Priest is chained on. */
  function altarOf(captive: Entity | undefined): Building | undefined {
    return captive?.kind === 'priest' && captive.chainedAt !== null
      ? world.building(captive.chainedAt)
      : undefined;
  }

  /** Whether the player's Altar holds a captive with a rune warded (FUN_00454cb0). */
  function warding(): boolean {
    return [...world.entities.values()].some(
      (e) => e.kind === 'priest' && e.runes > 0 && altarOf(e)?.owner === ui.viewer,
    );
  }

  /** Sounds due a while after what made them, by the tick they are due. */
  const echoes: { tick: number; name: string | undefined }[] = [];

  function later(name: string | undefined, seconds: number): void {
    echoes.push({ tick: world.tick + Math.round(seconds * TPS), name });
  }

  function echo(): void {
    for (let i = echoes.length - 1; i >= 0; i--) {
      if (echoes[i]!.tick <= world.tick) {
        data.sounds.play(echoes.splice(i, 1)[0]!.name);
      }
    }
  }

  /** "itIsDone2.wav" as the last rune is warded, then the Furies' answer (dais.cpp, FUN_004558e0):
   * for an Upgrade priestSacrifice4.wav at 1.5 s, else priestSacrifice2.wav at 4 s, and
   * thunderCrack.wav at 2.8 s either way. */
  function furies(captive: number): void {
    const altar = altarOf(world.entities.get(captive));
    const upgrade = altar?.gift === GIFT_UPGRADE;
    later(upgrade ? 'priestsacrifice4' : 'priestsacrifice2', upgrade ? UPGRADE_CRY : SACRIFICE_CRY);
    later('thundercrack', SACRIFICE_THUNDER);
    data.sounds.play('itisdone2');
  }

  /** altarBurnCollapse.wav now and then from an Altar whose captive the Furies are taking. */
  function crackle(): void {
    for (const e of world.entities.values()) {
      const altar = altarOf(e);

      if (altar?.upgrading === 0 && sacrificing(view, altar.id) && Math.random() < CRACKLE_CHANCE) {
        data.sounds.play('altarburncollapse', cellMiddle(altar));
      }
    }
  }

  /** Whether its owner is told that a unit was lost: "unitLost.wav" sounds for those with a `group`
   * in their .type file, but for the Ice Tower (FUN_004df140). What he salvages he does not miss. */
  function missed(type: string): boolean {
    return world.def(type).group !== '' && type !== ICE_TOWER;
  }

  function hear(event: SimEvent): void {
    const mine = event.who === ui.viewer;
    const { sounds } = data;
    const placeOf = (id: number) => {
      const cell = renderer.placeOf(id);
      return cell && cellMiddle(cell);
    };

    switch (event.what) {
      case 'bridge':
        return sounds.play(mine ? 'droppiece' : undefined);
      case 'build':
        return sounds.play(mine ? 'somethingcreated' : undefined);
      // A Salvage crumbles the unit away with collapse.wav (Damageable.cpp).
      case 'salvaged':
        return sounds.play('collapse', placeOf(event.data.id));
      // "Upgrading!" (Factory.cpp): upgradeDone.wav where the Workshop stands, upgradeComplete.wav
      // to its owner.
      case 'upgrade': {
        const workshop = world.entities.get(event.data.workshop);
        sounds.play(
          'upgradedone',
          workshop?.kind === 'building' ? cellMiddle(workshop) : undefined,
        );
        return sounds.play(mine ? 'upgradecomplete' : undefined);
      }
      // The Spell is heard by its owner alone, after the crack of the lightning.
      case 'spell':
        return mine
          ? later(unitSound(sounds.index, event.data.spell, 'active'), SPELL_HEARD)
          : undefined;
      case 'cast':
        return sounds.unit(event.data.spell, 'fire');
      case 'captured':
        return sounds.play(mine ? 'enemypriestcaptured' : 'ourpriestcaptured');
      case 'draw wished':
        return sounds.play(mine ? undefined : 'newwarnmessage');
      case 'alliance asked':
        return sounds.play(event.data.to === ui.viewer ? 'newwarnmessage' : undefined);
      case 'priest down': {
        const priest = world.priestOf(event.who);
        sounds.play('priestfall', priest && cellMiddle(priest));
        return sounds.play(mine ? 'ourpriestimmobile' : undefined);
      }
      // Everybody hears a Crystal Crab rob a transport (FUN_004289f0).
      case 'stolen':
        return sounds.play('crabsteal');
      case 'released':
        return sounds.play('priestfree');
      case 'rune call':
        return sounds.play(
          RUNE_CALLS[event.data.rune],
          cellMiddle(world.entities.get(event.data.priest)!),
        );
      case 'rune':
        return event.data.runes === RUNES ? furies(event.data.priest) : undefined;
      case 'bridge cracked':
        return sounds.play('bridgecrack', cellMiddle(event.data));
      case 'bridge fell':
        return sounds.play('bridgefall', cellMiddle(event.data));
      case 'islet fell':
        return sounds.play('islandfall', cellMiddle(event.data));
      case 'dissolved':
        sounds.play('dissolve', placeOf(event.data.id));
        return sounds.play(mine && missed(event.data.type) ? 'unitlost' : undefined);
      case 'destroyed':
        sounds.play(event.data.type === ALTAR ? 'altarburncollapse' : undefined);
        return sounds.play(
          mine && !event.data.melted && missed(event.data.type) ? 'unitlost' : undefined,
        );
      default:
        return undefined;
    }
  }

  /** What stays of an event after it has been seen. */
  function keep(event: SimEvent): void {
    if (event.what === 'build' && event.who === ui.viewer) {
      hotkeys.laid(event.data.id);
    } else if (event.what === 'sacrifice') {
      curtain = world.tick + AFTERMATH_SECONDS * TPS;

      if (event.who === me && world.multiplayer && !ui.watching) {
        // What the Furies gave is the player's for the battles to come.
        saveProfile(world.players.get(me)!, event.data.gift);
        promoted = event.data.gift === GIFT_RANK;
        ui.rank = loadProfile().rank + 1;
        data.onprogress?.();
      }
    }
  }

  function takeEvents(): void {
    for (const event of match.drainEvents()) {
      hear(event);
      keep(event);

      if (event.what === 'sacrifice') {
        renderer.sacrificed(event.data.altar);
      }

      if ((event.what === 'destroyed' || event.what === 'dissolved') && event.who === ui.viewer) {
        hotkeys.lost(renderer.placeOf(event.data.id));
      }

      if (event.what === 'destroyed' && event.data.melted) {
        renderer.meltdown(event.data.id);
      } else if (event.what === 'destroyed' || event.what === 'shattered') {
        renderer.explode(event.data.id);
      } else if (event.what === 'dissolved') {
        renderer.dissolved(event.data.id, event.data.from, event.data.to);
      } else if (event.what === 'salvaged') {
        renderer.collapse(event.data.id);
      } else if (
        event.what === 'chained'
        && event.who === ui.viewer
        && world.multiplayer
        && !ui.watching
      ) {
        // "SacrificeMenu": the gift is chosen in a window for 15 s (its $Timeout).
        ui.gift = { altar: event.data.altar, until: world.tick + GIFT_SECONDS * TPS };
      } else if (event.what === 'produce') {
        renderer.twinkle(event.data.workshop, 2);
      } else if (event.what === 'upgrade') {
        renderer.twinkle(event.data.workshop, 1);
      } else if (event.what === 'bridge fell') {
        renderer.fell(event.data);
      } else if (event.what === 'islet fell') {
        renderer.isletFell(event.data);
      } else if (event.what === 'ricochet') {
        renderer.ricochet(event.data.hit, event.data.to);
      } else if (event.what === 'spell') {
        renderer.strikeDown(event.data.transport);
      } else if (event.what === 'cast') {
        renderer.cast(event.data.transport, event.data.spell);
      } else if (event.what === 'bridge') {
        renderer.placed(event.data);
      } else if (event.what === 'build') {
        renderer.laid(event.data.id, event.who === ui.viewer);
      }

      tutorial?.note(event);
      pending.push(event);
    }
  }

  let logId = 0;
  const alarm = createAlarm(view);

  /** "Your island is under attack", at most once in 30 s. */
  function watchHome(): void {
    if (alarm(ui.viewer)) {
      data.sounds.play('islandunderattack');
      tell(m.event_island_attacked());
    }
  }

  /** A line of the log that is no event of the battle's. */
  function tell(text: string): void {
    hud.log([{ id: logId++, time: formatTime(world.tick), text, tone: 'bad' }]);
  }

  function renderLog(): void {
    const lines = pending.splice(0).flatMap((event) => {
      const line = describeEvent(view, ui.viewer, event);
      return line
        ? [{ id: logId++, time: formatTime(event.tick), text: line.text, tone: line.tone }]
        : [];
    });
    hud.log(lines);
  }

  const priest = world.priestOf(me)!;
  // "[Init]"'s <$ViewSpot,(XxY)> puts the view where the mission wants it; else on the Priest.
  centerOn(camera, mission?.view?.[0] ?? priest.x, mission?.view?.[1] ?? priest.y);
  (window as unknown as { ns: unknown }).ns = {
    world,
    match,
    playReplay,
    aiMove,
    camera,
    app,
    terrainG,
    ground,
    entityLayer,
    ui,
    animation: renderer,
    aiLog,
    ...(perf ? { perf: () => perf.snapshot() } : {}),
    cameraTools: { cellAt, zoomAt },
    advanceCamera: controls.updateCamera,
  };

  let hudTick = -1;
  let ended = false;
  /** The tick before which no page is opened, for a Sacrifice has just ended. */
  let curtain = 0;
  /** A page of the script is open: the game stands still and no event is raised meanwhile. */
  let reading = false;
  /** The buttons of the page of the script that is shown, in their order on it. */
  let shown: MissionButton[] = [];
  /** The `$Timeout` of the page shown, pressing its button by itself. */
  let timeout: ReturnType<typeof setTimeout> | undefined;

  /** The pages of tell.english the missions' buttons lead to. */
  const TELL: Record<string, MissionPage> = {
    denysalvage: { text: m.page_deny_salvage(), buttons: [] },
    tryagain: {
      text: m.page_try_again({ title: mission?.title ?? '' }),
      buttons: [
        { label: m.page_replay(), action: 'MissionRestart', arg: '0' },
        { label: m.page_leave_missions(), action: 'MissionAbort', arg: '1' },
      ],
    },
    abort: {
      text: m.page_abort(),
      buttons: [
        { label: m.page_main_menu(), action: 'LeaveBattle', arg: '1' },
        { label: m.page_replay(), action: 'MissionRestart', arg: '0' },
        { label: m.page_continue_mission(), action: 'DoNothing', arg: '0' },
      ],
    },
  };

  /**
   * Show a page of the script with its buttons, the game standing still. A page with none has an
   * OK (config.english `OkButton`); one that holds `<$Config,Done…>` completes the mission; one
   * with a `$Timeout` presses its button by itself (in real seconds).
   */
  function show(title: string, page: MissionPage): void {
    for (const { fury, units } of page.grants ? knowledgeTable(withheld) : []) {
      for (const { id } of fury === page.grants ? units : []) {
        withheld.delete(id);
      }
    }

    if (!page.text && !page.buttons.length) {
      goOn();
      return;
    }

    reading = true;
    // The others fight on in a shared battle, whatever one of them reads.
    ui.paused = !ui.online;
    resetClock();
    clearTimeout(timeout);
    const reviews = (button: MissionButton) => button.action === 'ShowTechnology';
    shown = page.buttons.filter((button) => !reviews(button));

    if (!shown.length) {
      shown = [{ label: m.page_continue(), action: 'DoNothing', arg: '0' }];
    }

    // "Review Knowledge" comes last: the first button is the one that moves the page on.
    shown.push(...page.buttons.filter(reviews));

    if (page.done && mission) {
      markDone(mission.id);
      data.onprogress?.();
    }

    if (page.timeout) {
      const { button } = page.timeout;
      timeout = setTimeout(() => press(button), page.timeout.seconds * MS_PER_SECOND);
    }

    // The heading is the first line, on its own, unless it is the epigraph.
    const heading = title ? null : /^([^"\n]{1,60})\n\n/.exec(page.text);
    hud.showPage(
      heading?.[1] ?? (page.text ? title : (mission?.title ?? title)),
      page.text.slice(heading?.[0].length ?? 0),
      shown.map((button) => button.label),
    );
  }

  /** The page that says no to what a tutorial does not let the player do yet. */
  function refusal(what: 'bridge' | 'salvage'): MissionPage | undefined {
    if (what === 'bridge') {
      return tutorial?.bridges === false ? mission?.pages.nobridgeyet : undefined;
    }

    return mission?.noSalvage && !tutorial?.salvage ? TELL.denysalvage : undefined;
  }

  /** The page that says what to do: the first of the briefing, or of a tutorial's step. */
  const objectives = () => tutorial?.page ?? 'a.';

  /** The player has looked around and come back to his Temple, by the key or by scrolling. */
  let strayed = false;

  function comesHome(): void {
    const temple = world.templeOf(me);

    if (!tutorial || !temple) {
      return;
    }

    const { sx, sy } = project(temple.x + temple.fx / 2, temple.y + temple.fy / 2);
    const [x, y] = [sx * camera.scale.x + camera.x, sy * camera.scale.y + camera.y];
    const seen = x > 0 && y > 0 && x < window.innerWidth && y < window.innerHeight;
    tutorial.wentHome ||= strayed && seen;
    strayed ||= !seen;
  }

  /** What the tutorial makes of the battle: its next page, if it is time for one. */
  function teach(): MissionPage | undefined {
    comesHome();
    const move = tutorial?.look(
      ui.selected === null ? undefined : (view.entities.get(ui.selected) ?? undefined),
    );

    if (move?.deselect) {
      ui.selected = null;
      hud.render();
      controls.drawOverlay();
    }

    return move?.page === undefined ? undefined : mission?.pages[move.page];
  }

  /** Put the page away and go on with the battle. */
  function goOn(): void {
    reading = false;
    hud.hidePage();
    ui.paused = false;
    resetClock();
    hud.render();
  }

  /** Do what a button of the script says (guide.cpp, FUN_0047b540, FUN_0047b3c0). */
  function press(button: MissionButton | undefined): void {
    clearTimeout(timeout);
    const arg = button?.arg.toLowerCase() ?? '';
    const next = button?.action === 'Tell' ? (mission?.pages[arg] ?? TELL[arg]) : undefined;

    if (next) {
      show('', next);
    } else if (button?.action === 'ShowTechnology') {
      // The page waits under the card, and is there again once it is closed.
      toggleCard('knowledge');
    } else if (button?.action === 'DoNothing' && !ended) {
      goOn();
    } else if (button?.action === 'DeclareDraw') {
      commands.push({ t: 'declareDraw', player: me });
      goOn();
    } else if (button?.action === 'ConfirmAlliance' || button?.action === 'RefuseAlliance') {
      const wish = button.action === 'ConfirmAlliance';
      commands.push({ t: 'alliance', player: me, to: Number(arg), wish });
      goOn();
    } else if (button?.action === 'MissionBegin') {
      leave?.(arg);
    } else if (button?.action === 'MissionRestart' && mission) {
      leave?.(mission.id);
    } else if (button?.action === 'MissionAbort' && arg === '0') {
      show('', TELL.abort!);
    } else {
      // "LeaveBattle", "MissionAbort,1", and what the remake does not know.
      leave?.();
    }
  }

  /** The menu of a mission in battle. */
  function missionMenu(): MissionPage {
    return {
      text: mission?.title ?? '',
      buttons: [
        { label: m.page_review(), action: 'Tell', arg: objectives() },
        { label: m.page_replay(), action: 'MissionRestart', arg: '0' },
        { label: m.page_leave_mission(), action: 'MissionAbort', arg: '0' },
        { label: m.page_continue_mission(), action: 'DoNothing', arg: '0' },
      ],
    };
  }

  /** The menu of a skirmish or a battle over the network. A Draw is for those still fighting: with
   * nobody else to ask it ends the battle at once. */
  function battleMenu(): MissionPage {
    const { players } = world;
    const mine = players.get(me);
    const asked = [...players.values()].filter((p) => p.id !== me && p.draw > 0);
    const draw = {
      label: asked.length ? m.page_draw_agree() : m.page_draw_declare(),
      action: 'DeclareDraw',
      arg: '0',
    };
    return {
      text: asked.length
        ? m.page_battle_draw({ name: asked.map((p) => nameOf(p.id)).join(', ') })
        : (ui.online ? m.page_battle : m.page_battle_alone)(),
      buttons: [playOn, ...(mine?.alive && mine.draw === 0 ? [draw] : []), toMenu],
    };
  }

  /** Whether a key is for a field, or for the buttons of a window over the map. */
  function elsewhere(event: KeyboardEvent): boolean {
    return (
      event.target instanceof HTMLInputElement
      || event.target instanceof HTMLSelectElement
      || (event.code === 'Tab' && document.querySelector('#overlay') !== null)
    );
  }

  /** "Review Mission Objectives - F8": the first page of the briefing again, or the page of the
   * tutorial's step; and the other keys of
   * the original, unless a page is open. */
  function onKey(event: KeyboardEvent): void {
    const page = mission?.pages[objectives()];

    if (event.key === 'F8' && page && !reading) {
      event.preventDefault();
      show('', page);
    } else if (!reading && !event.repeat && !elsewhere(event) && hotkeys.press(event)) {
      event.preventDefault();

      if (tutorial && hotkeyOf(event) === 'temple') {
        tutorial.wentHome = true;
      }
    }
  }

  window.addEventListener('keydown', onKey);

  /** The next page the mission's script brings up: an event the engine raised, or a timed one
   * that has come, unless the player's own Priest is dead (FUN_004fa120). */
  function nextPage(): MissionPage | undefined {
    if (!mission) {
      return undefined;
    }

    const event = nextEvent(view, me, raised);

    if (event) {
      return mission.pages[event];
    }

    const due = mission.timed[timedAt];

    if (due && world.tick > due.at * TPS) {
      timedAt++;
      return world.players.get(me)?.alive === false ? undefined : mission.pages[due.page];
    }

    return undefined;
  }

  document.addEventListener('visibilitychange', resetClock);
  hud.render();
  renderer.sync();
  minimap.draw();

  // A tutorial opens on its first page: how to play is what it is there to say.
  if (tutorial && mission?.pages['a.']) {
    show('', mission.pages['a.']);
  }

  /** The line to the server, while the battle is shared. */
  let link = net?.link;
  /** The turns that have come over it, which the battle steps on. */
  const lockstep = new Lockstep(world.tick);
  /** What else has come, each to be heeded once the turns before it are played: one who leaves does
   * so at the same moment of the battle for everybody. */
  const notices: { tick: number; heard: Heard }[] = [];

  const hearLine = (heard: Heard): void => {
    if (heard.t === 'turn') {
      lockstep.receive(heard.tick, heard.commands);
      catchUp();
    } else if (heard.t === 'turns') {
      lockstep.receiveAll(heard.from, heard.to, heard.commands);
      catchUp();
    } else {
      notices.push({ tick: lockstep.latest, heard });
    }
  };

  /** Whether so many turns are to be played that they are not shown, as when he comes back. */
  const rushing = (): boolean => link !== undefined && lockstep.backlog > RUSH_ABOVE;
  let rush: ReturnType<typeof setTimeout> | undefined;

  /** Behind another tab nothing is drawn and no frame comes, but the others fight on: take every step
   * there is. Whatever a step may wait for has to call this when it comes, a turn and a move of the
   * computer alike: the server sends no more turns to one who is far behind. A battle come back to
   * is caught up with in the same way, in the tab one looks at too. */
  function catchUp(): void {
    if (!link || !(document.hidden || rushing())) {
      return;
    }

    clearTimeout(rush);
    const missed = rushing();
    const until = performance.now() + RUSH_MS;
    let more = true;

    while (link && more && performance.now() < until && (document.hidden || rushing())) {
      more = stepOnce();
    }

    if (more && lockstep.backlog) {
      rush = setTimeout(catchUp);
    }

    if (rushing()) {
      const percent = Math.floor((world.tick / lockstep.latest) * PERCENT);
      ui.holdup = m.net_catching_up({ percent });
      hud.render();
      return;
    }

    if (missed) {
      // The battle as it is now, all at once.
      resetClock();
      renderer.repaint();
      minimap.repaint();
      hud.render();
    }

    if (document.hidden) {
      renderer.sync();
      conclude();
      heed();
    }
  }

  /** The battle is the player's own from here on: it steps by itself, and can be paused. `returning`:
   * the one the others fight is still there to come back to. */
  function unlink(returning = false): void {
    link?.close();
    link = undefined;
    clearTimeout(rush);

    if (!returning) {
      saveTicket(null);
    }

    // The others are out of it, and a Draw does not wait for them.
    for (const { id } of world.winner === null ? (net?.seats ?? []) : []) {
      if (id !== me) {
        commands.push({ t: 'presence', player: id, absent: true });
      }
    }

    ui.online = false;
    ui.holdup = '';
    resetClock();
    hud.render();
  }

  /** How far this battle is, with its hash now and then, for the server to compare. */
  function report(): void {
    // The server takes only so many messages a second.
    if (world.tick % (rushing() ? HASH_EVERY : REPORT_EVERY) === 0) {
      const hash = world.tick % HASH_EVERY === 0 ? world.hash() : null;
      link?.say({ t: 'at', tick: world.tick, hash });
    }
  }

  /** The name of a side of the battle. */
  const nameOf = (player: number) => {
    const side = world.players.get(player);
    return side ? sideName(side) : '';
  };

  const playOn = { label: m.page_net_play_on(), action: 'DoNothing', arg: '0' };
  const toMenu = { label: m.page_to_menu(), action: 'MissionAbort', arg: '1' };
  /** Whether the player has been told that his Priest is dead while the battle goes on. */
  let fallen = false;
  /** Those whose request for an alliance he has been shown. */
  const heardOut = new Set<number>();
  /** Whether he has achieved a new Rank and is yet to be told of it. */
  let promoted = false;

  /** "Alliance Requested": a page with the answers, once no other is read. What it asks can be
   * agreed to in the menu of the other's units as well. */
  function askForAlliance(): void {
    for (const { id, asks } of world.players.values()) {
      if (!asks.includes(me)) {
        heardOut.delete(id);
      } else if (!reading && !heardOut.has(id)) {
        heardOut.add(id);
        show(m.page_alliance(), {
          text: m.page_alliance_asked({ player: nameOf(id) }),
          buttons: [
            { label: m.page_alliance_yes(), action: 'ConfirmAlliance', arg: `${id}` },
            { label: m.page_alliance_no(), action: 'RefuseAlliance', arg: `${id}` },
          ],
        });
      }
    }
  }

  /** A skirmish ends on the simulation's verdict, with the multiplayer end's music. */
  function conclude(): void {
    if (mission || ended || world.tick < curtain) {
      return;
    }

    const result = outcome(world, me);
    const { players } = world;

    // "Priest is Dead!": his side fights on without him, and wins if its allies do.
    if (!result && !fallen && !ui.watching && players.get(me)?.alive === false) {
      fallen = true;
      const helped = [...players.values()].some((p) => p.alive && !world.hostile(p.id, me));
      show(m.page_fallen(), {
        text: helped ? m.page_fallen_allies() : m.page_fallen_alone(),
        buttons: [playOn, toMenu],
      });
    }

    const rank = promoted ? m.page_new_rank_text({ rank: ui.rank }) : '';

    if (rank && !result) {
      show(m.page_new_rank(), { text: rank, buttons: [playOn] });
    }

    promoted = false;

    if (!result && !ui.watching) {
      askForAlliance();
    }

    if (result) {
      ended = true;
      unlink();
      renderLog();
      const beaten = players.size > 2 ? m.page_enemies_sacrificed() : m.page_enemy_sacrificed();
      const [title, text] = {
        won: [m.page_victory(), beaten],
        lost: [m.page_defeat(), m.page_own_sacrificed()],
        draw: [m.page_draw(), m.page_draw_text()],
      }[result];
      // A Draw has no music of its own: it is over with the menu's (0x4e93fa).
      const music = { won: 'fanfare', lost: 'defeat', draw: 'ser22' }[result];
      data.sounds.music(music, result === 'draw');
      show(title!, { text: [text!, rank].filter(Boolean).join('\n\n'), buttons: [toMenu] });
    }
  }

  /** Those on the line besides the player, and those who may be back on it. */
  const others = new Set(net?.seats.map(({ id }) => id).filter((id) => id !== me));
  const away = new Set<number>();
  /** What the battle waits for, in words. */
  let awaited = '';

  const holdUp = (what: string): void => {
    awaited = what;
    ui.holdup = what;
    hud.render();
  };

  /** One of the others is out of the battle, for good or while his line is broken. */
  function parted(player: number, lost: boolean): void {
    if (!others.delete(player)) {
      return;
    }

    const name = nameOf(player);

    if (lost) {
      away.add(player);
    }

    if (others.size > 0) {
      tell(lost ? m.net_dropped({ name }) : m.net_left_battle({ name }));
    } else if (away.size > 0) {
      show(m.page_net_left(), {
        text: m.page_net_away_text({ name: [...away].map(nameOf).join(', ') }),
        buttons: [playOn, toMenu],
      });
    } else {
      unlink();
      show(m.page_net_left(), {
        text: m.page_net_left_text({ name }),
        buttons: [playOn, toMenu],
      });
    }
  }

  /** Why there is no line any more, and whether the battle may be come back to. */
  function cutOff(why: Refusal | 'lost'): void {
    const returning = why === 'lost' || why === 'late' || why === 'moved';
    unlink(returning);

    if (why === 'moved') {
      ended = true;
      show(m.page_net_moved(), { text: m.page_net_moved_text(), buttons: [toMenu] });
    } else {
      const text = returning ? m.page_net_lost_text() : m.page_net_gone_text();
      show(m.page_net_lost(), { text, buttons: [playOn, toMenu] });
    }
  }

  /** Heed what has come over the line, as far as the battle has got. */
  function heed(): void {
    while (link && notices.length && notices[0]!.tick <= world.tick) {
      const { heard } = notices.shift()!;

      switch (heard.t) {
        case 'waiting': {
          const late = heard.players.find((player) => player !== me);
          holdUp(late === undefined ? '' : m.net_waiting({ name: nameOf(late) }));
          break;
        }

        case 'broken':
          holdUp(m.net_broken());
          break;
        case 'resumed':
          holdUp('');
          tell(m.net_restored());
          break;
        case 'left':
          parted(heard.player, heard.away === true);
          break;
        case 'back':
          if (away.delete(heard.player)) {
            others.add(heard.player);
            tell(m.net_back({ name: nameOf(heard.player) }));
          }

          break;
        case 'split':
          unlink();
          ended = true;
          show(m.page_net_split(), { text: m.page_net_split_text(), buttons: [toMenu] });
          break;
        case 'lost':
          cutOff('lost');
          break;
        case 'refused':
          cutOff(heard.why);
          break;
      }
    }
  }

  /** One tick, or false while the computer's moves owed on it, or the turn of a shared battle, are
   * still to come. */
  const stepWorld = (): boolean => {
    // The turn is taken only together with the moves owed: either may have to be waited for.
    const owed = !link || lockstep.backlog ? schedule.take(world.tick) : null;

    if (!owed) {
      return false;
    }

    requestAi();
    match.step([...((link ? lockstep.take() : null) ?? commands.splice(0)), ...owed]);

    if (link) {
      report();
    }

    return true;
  };

  /** One tick and what is seen and heard of it, or false while it cannot be taken yet. */
  const stepOnce = (): boolean => {
    const unseen = rushing();
    const stepped = perf ? perf.measure('simulationTick', stepWorld) : stepWorld();

    if (!stepped) {
      return false;
    }

    if (unseen) {
      match.drainEvents().forEach(keep);
      return true;
    }

    takeEvents();
    watchHome();
    echo();
    crackle();
    renderer.capture();
    return true;
  };

  report();
  link?.listen(hearLine);

  app.ticker.add((t) => {
    sky.setSize(app.screen.width, app.screen.height);
    sky.tileScale.set(camera.scale.x);
    flash.setSize(app.screen.width, app.screen.height);
    flash.alpha = Math.max(0, flash.alpha - (SKY_FLASH * t.deltaMS) / SKY_FLASH_MS);
    flash.visible = flash.alpha > 0;

    // What has been missed is not shown: see catchUp.
    if (document.hidden || rushing()) {
      return;
    }

    controls.updateCamera(t.deltaMS);
    data.sounds.follow();

    perf?.frame();

    if (link && commands.length) {
      link.say({ t: 'orders', commands: commands.splice(0, MAX_ORDERS) });
    }

    const pace = link ? lockstep.pace : 1;
    const steps = ui.paused ? 0 : clock.advance(t.deltaMS * pace, stepOnce);
    conclude();
    heed();
    takeEvents();

    if (perf) {
      perf.measure('renderSync', () => renderer.sync(clock.alpha));
    } else {
      renderer.sync(clock.alpha);
    }

    const selected = ui.selected === null ? undefined : world.entities.get(ui.selected);

    if (!selected || hiddenFrom(selected, ui.viewer)) {
      ui.selected = null;
    }

    hud.advance(t.deltaMS);

    if (steps) {
      controls.drawOverlay();
    }

    if (world.tick - hudTick >= HUD_REFRESH_TICKS) {
      hudTick = world.tick;

      if (link) {
        ui.holdup = lockstep.backlog > FAR_BEHIND ? m.net_behind() : awaited;
      }

      hud.render();
      renderLog();
      minimap.draw();
    }

    const watched = world.tick < curtain;
    const told = reading || ended || watched ? undefined : (nextPage() ?? teach());

    if (told) {
      show('', told);
    }
  });

  data.sounds.thundered = () => {
    flash.alpha = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SKY_FLASH;
  };
  data.sounds.ambience(true);
  playFury(Math.floor(Math.random() * FURY_TRACKS.length));
  const next = await left;

  if (link) {
    unlink();
  }

  data.sounds.ambience(false);
  data.sounds.thundered = () => {};
  data.sounds.music(null);
  controls.dispose();
  minimap.dispose();
  hud.dispose();
  document.removeEventListener('visibilitychange', resetClock);
  window.removeEventListener('keydown', onKey);
  perf?.dispose();
  thinkers.forEach((thinker) => thinker.terminate());
  app.destroy(true, { children: true });
  root.hidden = true;
  delete (window as unknown as { ns?: unknown }).ns;
  return next;
}

function formatTime(tick: number): string {
  return `${(tick / TPS).toFixed(1)}s`;
}
