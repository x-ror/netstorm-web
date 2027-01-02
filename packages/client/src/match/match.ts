import {
  FixedStepClock,
  aiMove,
  ReplayRecorder,
  TPS,
  playReplay,
  type Command,
  type DefTable,
  type Event as SimEvent,
} from '@netstorm/sim';
import type { Texture } from 'pixi.js';
import type { Encyclopedia } from '../game/unit-data.js';
import type { Maps, Mission } from '../game/game-data.js';
import { MissionScript } from '../game/mission-script.js';
import { normalizeOptions, opponentOf, type MatchOptions } from '../game/options.js';
import { createMatchWorld, createNetWorld, ME, outcome } from '../game/setup.js';
import { report } from '../game/report.js';
import type { NetBattle } from './net.js';
import { hiddenFrom } from '../render/presentation.js';
import { createWorldRenderer, type WorldRenderer } from '../render/renderer.js';
import { createControls } from '../input/controls.js';
import { createHotkeys, hotkeyOf, keyList } from '../input/hotkeys.js';
import { knowledgeCard } from '../ui/knowledge-model.js';
import { priestBuilds } from '../ui/selected-model.js';
import { createHud } from '../ui/hud.js';
import { paintSides, type Atlas } from '../render/assets.js';
import { COLOUR_NAMES, colourOf } from '../render/owner-colours.js';
import type { Sounds } from '../audio/sound.js';
import { saveVolumes } from '../audio/volumes.js';
import { BattleSounds } from '../audio/battle-sounds.js';
import { createMinimap } from '../render/minimap.js';
import { m } from '../paraglide/messages.js';
import { cellAt, centerOn, zoomAt } from '../render/camera.js';
import { createAlarm } from '../audio/alarm.js';
import { project } from '../render/projection.js';
import { createUiState, type Tool } from '../input/ui-state.js';
import { PerformanceMonitor } from './perf.js';
import { BattleLog } from './battle-log.js';
import { Computers } from './computers.js';
import { Ending } from './ending.js';
import { Pages, type Course, type MatchExit } from './pages.js';
import { openScreen } from './screen.js';
import { SharedBattle } from './shared-battle.js';

const MS_PER_SECOND = 1000;

/** What a battle is, for the journal of the server. */
function modeOf(shared: boolean, scripted: boolean, watching: boolean) {
  if (watching) {
    return 'watch';
  }

  if (shared) {
    return 'network';
  }

  if (scripted) {
    return 'mission';
  }

  return 'skirmish';
}

const HUD_REFRESH_TICKS = 5;
/** The gift window of a Sacrifice closes by itself after this, keeping the gift chosen. */
const GIFT_SECONDS = 15;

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
  /** The player's commands of the tick to come. */
  const commands: Command[] = [];
  const order = (command: Command): void => void commands.push(command);
  const ui = createUiState(me);
  ui.online = net !== undefined;
  // Until the first press tells: what the panels say is for a finger on a phone or a tablet.
  ui.touch = matchMedia('(pointer: coarse)').matches;
  // Watching, the computer plays every side and the screen only looks on, through one side's
  // eyes at a time.
  const opponent = opponentOf(options);
  ui.spectator = Boolean(net?.spectator);
  ui.watching = ui.spectator || (!net && opponent === 'watch');
  ui.muted = data.sounds.muted; // the choice outlives a match
  const { app, camera, layers, ...screen } = await openScreen(data.sounds);
  const script = new MissionScript(mission, view, me, (x, y) => {
    const { sx, sy } = project(x, y);
    const [atX, atY] = [sx * camera.scale.x + camera.x, sy * camera.scale.y + camera.y];
    return atX > 0 && atY > 0 && atX < window.innerWidth && atY < window.innerHeight;
  });
  ui.denied = script.denied;
  // `?perf=1`: time the match; read the numbers with `ns.perf()` (docs/architecture.md).
  const perf =
    new URLSearchParams(location.search).get('perf') === '1'
      ? new PerformanceMonitor(world, app.renderer)
      : undefined;
  paintSides(data.atlas, data.textures, [...world.players.keys()].map(colourOf));
  const renderer = createWorldRenderer({
    world: view,
    viewer: () => ui.viewer,
    layers,
    textures: data.textures,
    sounds: data.sounds,
    hotFeet: data.hotFeet,
    burning: data.burning,
    selected: () => ui.selected,
    look: ui,
  });

  root.hidden = false;
  let leave: (next?: MatchExit) => void = () => {};
  /** Resolved when the match is left, with the mission to go straight on to or a rematch. */
  const left = new Promise<MatchExit>((resolve) => {
    leave = resolve;
  });
  const clock = new FixedStepClock(TPS);
  const course: Course = { ended: false, curtain: 0 };
  // Every player of a shared battle works the computers' moves out for himself, all from the same
  // world, options and seed, so they come out the same and nobody has to send them.
  const { difficulty, seed } = net ? normalizeOptions(net.settings, []) : options;
  // Every other side is played by the computer; watching, the player's side too. A tutorial has
  // nobody to play its other side.
  const computer = (player: number) =>
    net
      ? world.players.get(player)?.ai === true
      : !mission?.tutorial
        && !mission?.sides[player]?.off
        && (ui.watching || (opponent === 'ai' && player !== me));
  const computers = new Computers({
    world,
    sides: [...world.players.keys()].filter(computer),
    mission,
    difficulty,
    seed,
    moved: (ms) => {
      perf?.record('ai', ms);
      shared.catchUp();
    },
  });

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
  /** Draw the map anew, whatever has changed on it. */
  const repaint = () => {
    renderer.repaint();
    minimap.repaint();
  };
  /** Look through another side's eyes: its colours, panels, sounds and log, at its Priest. */
  const lookThrough = (player: number) => {
    if (!ui.watching || player === ui.viewer || !world.players.has(player)) {
      return;
    }

    ui.viewer = player;
    ui.selected = null;
    repaint();
    const priest = world.priestOf(player);

    if (priest) {
      centerOn(camera, priest.x, priest.y);
    }

    hud.render();
    controls.drawOverlay();
  };
  /** Put the computer's reasons on the clipboard with how the match was set up, or into a file when
   * the browser keeps the clipboard closed. */
  const copyAiLog = async () => {
    const text = [
      `NetStorm Web, AI log. Match: ${JSON.stringify(net?.settings ?? options)}`,
      ...computers.log,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      log.tell(m.ai_log_copied({ lines: computers.log.length }), 'info');
    } catch {
      saveFile(`netstorm-ai-${seed}-${world.tick}.txt`, text);
      log.tell(m.ai_log_saved(), 'info');
    }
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
  const toggleSound = () => {
    ui.muted = !ui.muted;
    data.sounds.muted = ui.muted;
    data.sounds.ambience(true); // start the wind again, or still it
    hud.render();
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
      toggleSound,
      soundCard: () => hud.toggleCard({ kind: 'sound', volumes: data.sounds.volumes }),
      setVolume: (kind, volume) => {
        data.sounds.setVolume(kind, volume);
        saveVolumes(data.sounds.volumes);
      },
      findPriest: () => hotkeys.findPriest(),
      salvageSelected: () => controls.salvageSelected(),
      produceSelected: (type) => controls.produceSelected(type),
      upgradeSelected: () => controls.upgradeSelected(),
      meltdownSelected: () => controls.meltdownSelected(),
      sendStorm: (to, amount) => controls.sendStorm(to, amount),
      alliance: (to, wish) => controls.alliance(to, wish),
      castSelected: () => controls.castSelected(),
      gift: (gift) => {
        if (ui.gift) {
          order({ t: 'altarGift', player: ui.viewer, altar: ui.gift.altar, gift });
          ui.gift = null;
          hud.render();
        }
      },
      giftSelected: (gift) => {
        if (ui.selected !== null) {
          order({ t: 'altarGift', player: ui.viewer, altar: ui.selected, gift });
        }
      },
      pray: (spell) => order({ t: 'pray', player: ui.viewer, spell }),
      dropSelected: () => controls.dropSelected(),
      deliverSelected: () => controls.deliverSelected(),
      view: lookThrough,
      keys: () => toggleCard('keys'),
      knowledge: () => toggleCard('knowledge'),
      copyAiLog: () => void copyAiLog(),
      toggleChat: () => {
        if (ui.online && net?.chat) {
          hud.toggleChat();
        }
      },
      sendChat: (text, allies) => {
        const targets = !net?.spectator && allies ? [...world.players.get(me)!.allies] : undefined;
        shared.say(text, targets);
      },
      page: (button) => pages.press(button),
      exit: () => {
        if (!mission && (course.ended || ui.watching)) {
          leave();
        } else {
          pages.showMenu();
        }
      },
    },
    data.atlas,
    data.encyclopedia,
    // The computer's reasons are a tool for working on it: the dev server only.
    import.meta.env.DEV && [...world.players.keys()].some(computer),
    Boolean(net?.chat),
  );
  const log = new BattleLog(
    view,
    () => ui.viewer,
    (lines) => hud.log(lines),
  );
  const onprogress = () => data.onprogress?.();
  /** What is played, and how it has ended so far, for the journal of the server. */
  const played = {
    mode: modeOf(net !== undefined, mission !== undefined, ui.watching),
    ...(mission && { mission: mission.id }),
  } as const;
  const began = performance.now();
  let completed = false;
  const tellEnd = (gone: 'left' | 'closed') => {
    const result = completed ? 'won' : (outcome(view, me) ?? gone);
    const seconds = Math.round((performance.now() - began) / MS_PER_SECOND);
    report({ kind: 'played', ...played, result, seconds });
  };
  const closed = () => tellEnd('closed');
  report({ kind: 'play', ...played });
  window.addEventListener('pagehide', closed);
  const pages = new Pages({
    world: view,
    me,
    ui,
    script,
    course,
    window: hud,
    order,
    resetClock,
    showKnowledge: () => toggleCard('knowledge'),
    leave,
    // Pages have one thing to tell of: the mission is completed.
    onprogress: () => {
      completed = true;
      onprogress();
    },
  });
  const controls = createControls({
    world: view,
    ui,
    app,
    camera,
    overlay: layers.overlay,
    ghost: layers.ghost,
    textures: data.textures,
    hotFeet: data.hotFeet,
    submit: order,
    sounds: data.sounds,
    nextViewer: () => {
      const sides = [...world.players.keys()];
      lookThrough(sides[(sides.indexOf(ui.viewer) + 1) % sides.length]!);
    },
    changed: () => hud.render(),
    picked: (id) => renderer.flash(id),
    spotOf: (id) => renderer.spotOf(id),
    togglePause,
    allows: (what) => {
      const page = script.refusal(what);

      if (page) {
        pages.show('', page);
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
    toggleChat: () => {
      if (ui.online && net?.chat) {
        hud.toggleChat();
      }
    },
    toggleCard,
    toggleSound,
  });
  const minimapCanvas = document.createElement('canvas');
  minimapCanvas.className = 'sheet minimap';
  root.append(minimapCanvas);
  const minimap = createMinimap(minimapCanvas, view, () => ui.viewer, camera);
  const battleSounds = new BattleSounds({
    world: view,
    sounds: data.sounds,
    viewer: () => ui.viewer,
    placeOf: (id) => renderer.placeOf(id),
    over: () => course.ended,
  });
  const ending = new Ending({
    world: view,
    me,
    ui,
    pages,
    course,
    ended: () => {
      shared.unlink();
      log.flush();
    },
    music: (track, loop) => data.sounds.music(track, loop),
    onprogress,
    rematch: Boolean(net?.room && net?.chat && !net?.spectator),
  });
  /** A mission ends by its script. */
  const conclude = () => {
    if (!mission) {
      ending.conclude();
    }
  };
  const shared = new SharedBattle({
    world,
    net,
    me,
    ui,
    pages,
    course,
    order,
    step: () => stepOnce(),
    tell: (text) => log.tell(text),
    resetClock,
    render: () => hud.render(),
    repaint,
    settle: () => {
      renderer.sync();
      conclude();
    },
    onChatHistory: (lines) => hud.setChatHistory(lines, net?.me ?? null),
    onChat: (line) => {
      const shown = hud.addChat(line, net?.me ?? null);

      if (shown && line.from !== (net?.me ?? null)) {
        data.sounds.play('newwarnmessage');
        const sender =
          line.name
          || (line.seat !== undefined
            ? COLOUR_NAMES[colourOf(line.seat)]()
            : m.net_chat_nameless());
        let text = m.net_chat_log({ name: sender, text: line.text });

        if (line.observer) {
          text = m.net_chat_log_observer({ name: sender, text: line.text });
        } else if (line.allies) {
          text = m.net_chat_log_allies({ name: sender, text: line.text });
        }

        log.tell(text, 'chat');
      }
    },
  });

  /** What stays of an event after it has been seen. */
  function keep(event: SimEvent): void {
    if (event.what === 'build' && event.who === ui.viewer) {
      hotkeys.laid(event.data.id);
    } else if (event.what === 'sacrifice') {
      ending.sacrificed(event);
    }
  }

  /** Take the tick's events: they are heard and seen at once, the log is written with the next
   * refresh of the panels. */
  function takeEvents(): void {
    for (const event of match.drainEvents()) {
      battleSounds.hear(event);
      keep(event);
      showEvent(renderer, event, event.who === ui.viewer);

      if ((event.what === 'destroyed' || event.what === 'dissolved') && event.who === ui.viewer) {
        hotkeys.lost(renderer.placeOf(event.data.id));
      } else if (
        event.what === 'chained'
        && event.who === ui.viewer
        && world.multiplayer
        && !ui.watching
      ) {
        // "SacrificeMenu": the gift is chosen in a window for 15 s (its $Timeout).
        ui.gift = { altar: event.data.altar, until: world.tick + GIFT_SECONDS * TPS };
      }

      script.tutorial?.note(event);
      log.note(event);
    }
  }

  const alarm = createAlarm(view);

  /** "Your island is under attack", at most once in 30 s. */
  function watchHome(): void {
    if (alarm(ui.viewer)) {
      data.sounds.play('islandunderattack');
      log.tell(m.event_island_attacked());
    }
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
    terrainG: layers.terrain,
    ground: layers.ground,
    entityLayer: layers.entities,
    ui,
    animation: renderer,
    aiLog: computers.log,
    ...(perf ? { perf: () => perf.snapshot() } : {}),
    cameraTools: { cellAt, zoomAt },
    advanceCamera: controls.updateCamera,
  };

  /** "Review Mission Objectives - F8", and the other keys of the original, unless a page is open. */
  function onKey(event: KeyboardEvent): void {
    if (pages.reading) {
      return;
    }

    if (event.key === 'F8' && pages.review()) {
      event.preventDefault();
    } else if (!event.repeat && !isElsewhere(event) && hotkeys.press(event)) {
      event.preventDefault();

      if (script.tutorial && hotkeyOf(event) === 'temple') {
        script.tutorial.wentHome = true;
      }
    }
  }

  window.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', resetClock);
  hud.render();
  renderer.sync();
  minimap.draw();

  if (script.opening) {
    pages.show('', script.opening);
  }

  /** One tick, or false while the computer's moves owed on it, or the turn of a shared battle, are
   * still to come. */
  const stepWorld = (): boolean => {
    // The turn is taken only together with the moves owed: either may have to be waited for.
    const owed = shared.ready ? computers.take() : null;

    if (!owed) {
      return false;
    }

    computers.request();
    match.step([...shared.take(commands), ...owed]);
    shared.report();
    return true;
  };

  /** One tick and what is seen and heard of it, or false while it cannot be taken yet. */
  const stepOnce = (): boolean => {
    const unseen = shared.rushing;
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
    battleSounds.tick();
    renderer.capture();
    return true;
  };

  /** Let go of a selected unit that is gone or out of sight. */
  const checkSelected = () => {
    const selected = ui.selected === null ? undefined : world.entities.get(ui.selected);

    if (!selected || hiddenFrom(selected, ui.viewer)) {
      ui.selected = null;
    }
  };

  /** Bring up the next page of the script or the tutorial, if it is time for one. */
  const turnPage = () => {
    if (pages.reading || course.ended || world.tick < course.curtain) {
      return;
    }

    const next = script.next();

    if (next) {
      pages.show('', next);
      return;
    }

    const { page, deselect } = script.teach(
      ui.selected === null ? undefined : view.entities.get(ui.selected),
    );

    if (deselect) {
      ui.selected = null;
      hud.render();
      controls.drawOverlay();
    }

    if (page) {
      pages.show('', page);
    }
  };

  shared.listen();
  let hudTick = -1;

  app.ticker.add(({ deltaMS }) => {
    screen.advance(deltaMS);

    // What has been missed is not shown: see SharedBattle.catchUp.
    if (document.hidden || shared.rushing) {
      return;
    }

    controls.updateCamera(deltaMS);
    data.sounds.follow();
    perf?.frame();
    shared.send(commands);
    const steps = ui.paused ? 0 : clock.advance(deltaMS * shared.pace, stepOnce);
    conclude();
    shared.heed();
    takeEvents();

    if (perf) {
      perf.measure('renderSync', () => renderer.sync(clock.alpha));
    } else {
      renderer.sync(clock.alpha);
    }

    checkSelected();
    hud.advance(deltaMS);

    if (steps) {
      controls.drawOverlay();
    }

    if (world.tick - hudTick >= HUD_REFRESH_TICKS) {
      hudTick = world.tick;
      shared.refresh();
      hud.render();
      log.flush();
      minimap.draw();
    }

    turnPage();
  });

  data.sounds.ambience(true);
  battleSounds.startMusic();
  const next = await left;
  window.removeEventListener('pagehide', closed);
  tellEnd('left');
  shared.leave();
  data.sounds.ambience(false);
  data.sounds.music(null);
  controls.dispose();
  minimap.dispose();
  hud.dispose();
  document.removeEventListener('visibilitychange', resetClock);
  window.removeEventListener('keydown', onKey);
  perf?.dispose();
  computers.dispose();
  screen.close();
  root.hidden = true;
  delete (window as unknown as { ns?: unknown }).ns;
  return next;
}

/** Show an event on the map. */
function showEvent(renderer: WorldRenderer, event: SimEvent, mine: boolean): void {
  switch (event.what) {
    case 'sacrifice':
      renderer.sacrificed(event.data.altar);
      break;
    case 'destroyed':
      if (event.data.melted) {
        renderer.meltdown(event.data.id);
      } else {
        renderer.explode(event.data.id);
      }

      break;
    case 'shattered':
      renderer.explode(event.data.id);
      break;
    case 'dissolved':
      renderer.dissolved(event.data.id, event.data.from, event.data.to);
      break;
    case 'salvaged':
      renderer.collapse(event.data.id);
      break;
    case 'produce':
      renderer.twinkle(event.data.workshop, 2);
      break;
    case 'upgrade':
      renderer.twinkle(event.data.workshop, 1);
      break;
    case 'bridge fell':
      renderer.fell(event.data);
      break;
    case 'islet fell':
      renderer.isletFell(event.data);
      break;
    case 'ricochet':
      renderer.ricochet(event.data.hit, event.data.to);
      break;
    case 'spell':
      renderer.strikeDown(event.data.transport);
      break;
    case 'cast':
      renderer.cast(event.data.transport, event.data.spell);
      break;
    case 'bridge':
      renderer.placed(event.data);
      break;
    case 'build':
      renderer.laid(event.data.id, mine);
      break;
    default:
      break;
  }
}

/** Whether a key is for a field, or for the buttons of a window over the map. */
function isElsewhere(event: KeyboardEvent): boolean {
  return (
    event.target instanceof HTMLInputElement
    || event.target instanceof HTMLSelectElement
    || (event.code === 'Tab' && document.querySelector('.overlay') !== null)
  );
}

/** Let the browser save a text as a file. */
function saveFile(name: string, text: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
