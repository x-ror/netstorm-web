# Architecture

A battle is an ordered stream of commands applied to a world ten times a second. The same starting world and the same commands must produce the same result in every browser. That contract supports computer opponents, replays and network play.

## Four packages

| Package | Owns | Entry points |
| --- | --- | --- |
| [Simulation](../packages/sim/src/) | World state, rules, map generation, computer players and serialization | [World](../packages/sim/src/world.ts), [WorldView](../packages/sim/src/view.ts), [commands](../packages/sim/src/commands.ts) |
| [Client](../packages/client/src/) | Menus, input, the match loop, presentation and local progress | [Startup](../packages/client/src/main.ts), [match](../packages/client/src/match/match.ts), [UI contracts](../packages/client/src/ui/contracts.ts) |
| [Network](../packages/net/src/) | Shared message formats, progress merging and turn order | [Protocol](../packages/net/src/protocol.ts), [lockstep](../packages/net/src/lockstep.ts) |
| [Server](../packages/server/src/) | Connections, lobby, rooms, turn distribution, accounts and event records | [HTTP and WebSocket handlers](../packages/server/src/server.ts), [room](../packages/server/src/room.ts) |

The simulation has no dependency on PixiJS, the DOM, network requests or browser time. A local game needs only the client and simulation. A network game runs a copy of the simulation in each browser.

## Follow a command

Consider placing a bridge. [Controls](../packages/client/src/input/controls.ts) translate a pointer position into a cell. The preview calls `canDropPiece`, which uses the same site check as the placement command. A preview can become stale while another player acts, so the world always checks again when the command executes.

1. Input and Svelte controls read `World.view()` and submit typed commands through callbacks. The view is a live, deeply read-only TypeScript interface. Code that needs a historical value must capture it.
2. A local match queues commands for the next step. A network match waits for the server to include them in a turn.
3. `World.execute` returns success or a typed error. `World.step` turns a refusal into a `rejected` event. The older `apply` interface returns `null` on success or the error code.
4. The match drains events after each step, including intermediate steps during catch-up. Presentation code uses them for effects, sound and the battle log. The renderer reads the resulting state.

Put new eligibility rules in [the simulation](../packages/sim/src/rules/). Reuse them for previews and explanations in the client. Changes to the camera, selection or animation belong in the client alone.

## Tick order

A local [fixed-step clock](../packages/sim/src/clock.ts) advances in 100 ms increments, caps accumulated time at five steps by default and can wait for a pending command. A hidden local match suspends play. The network clock must account for every server turn.

The order in [`World.step`](../packages/sim/src/world.ts) affects the outcome.

1. Clear per-step blast tracking and execute the incoming commands in order.
2. Rebuild the transport index, increment the tick and update each player.
3. Age bridges on scan ticks. Lift expired veils, land shots, update geysers, inject resources and update obelisks.
4. Capture the entity list in insertion order. Skip removed and spellbound entities. Update each transport, Priest, building or flyer in its place in that list.
5. Resolve the draw timer.

A building placed by an incoming command can act on that tick. A flyer spawned during the entity loop waits until the next one. Grouping updates by entity type would change who gets to act first.

## State and spatial queries

The map uses 256 × 256 typed arrays for terrain, ownership, bridge links, island identity, wear and occupancy. `occupant` is authoritative. Some starting scenarios have overlapping footprints, so the entity list alone cannot reconstruct it.

[Pathfinding](../packages/sim/src/spatial/pathfinding.ts) reuses queues, predecessor arrays and visit markers. Use `findPath` for the nearest acceptable destination and `floodFrom` when several destinations share one origin. Ground access depends on connections as well as neighboring cell coordinates.

[CellIndex](../packages/sim/src/cell-index.ts) tracks transports by cell. A moving transport keeps its original tie-breaking priority among occupants. Remove dead targets from consideration. Guns use [reach](../packages/sim/src/rules/reach.ts) to test geometry against candidate entities. The same geometry informs placement hints and computer decisions.

## Computer players

[`aiMove`](../packages/sim/src/ai.ts) reads a view and returns ordinary commands. Each computer side has its own [worker](../packages/client/src/match/ai-worker.ts) and memory outside the world. [Computers](../packages/client/src/match/computers.ts) requests a move one second of simulation time ahead. The [schedule](../packages/client/src/match/ai-schedule.ts) waits for all replies due on a tick and sorts them by side number. Worker completion order cannot decide a battle.

- **Missions** use the [original opponent](ai-original.md). The mission sets its abilities, income and timing. The worker reports when that side should wake again.
- **Skirmishes** use a [priority-ordered turn](../packages/sim/src/ai/skirmish/turn.ts). Each step inherits the budget, reserved cells and orders left by earlier steps. Rescue, capture and replacing a lost Temple take priority over routine expansion. Ground access, air routes and enemy fire inform transport routes and bridge targets.

When diagnosing a stalled opponent, trace the whole chain. A full hand can prevent a new draw. A route can reach a geyser yet expose every returning carrier to fire. A bridge can approach a target without leaving space for a weapon. Compare several fixed seeds with [the arena](development.md#reproduce-a-performance-or-ai-issue) before changing a priority.

## Client and rendering

[Startup](../packages/client/src/main.ts) loads definitions, translations, mission data and textures. The menu chooses a setup, [game setup](../packages/client/src/game/setup.ts) constructs the world and the match loop connects input, simulation and presentation. Svelte renders the menu and HUD through plain models. PixiJS owns the battlefield.

### Coordinates and input

[Projection](../packages/client/src/render/projection.ts) maps one cell to a 16 × 11 pixel rectangle, normally drawn at 2× with nearest-neighbor sampling. This interpretation comes from the grass tiles, straight island rims and visible front edges of bridge planks. Route both drawing and hit testing through `project` and `unproject`.

The camera moves on frame time. Dragging, the minimap and discrete zoom respond immediately. Round the final offset to physical pixels for crisp edges. Placement, selection and path checks use simulation cells even when a sprite is between cells. A touch previews a placement before confirmation. A long press gives access to the context menu. Two fingers pan the map and change the zoom level. A tap that gives no order where it lands means the nearest unit a fingertip covers. See the [client brief](../packages/client/PRODUCT.md).

### Motion and depth

Capture adjacent simulation samples even when one display frame covers multiple ticks. Interpolate mobile units between those samples using clock `alpha`. This trades one tick of visual latency for smooth motion. Reset the samples on discontinuities such as a replay seek or a visibility change. Keep impacts, removal and sound tied to simulation events.

Sort ground sprites by the displayed point where they meet the ground. Attach overlays and health bars to the displayed sprite. Flyers have a separate layer above ground units and below effects. Keep the camera, ground and moving entities in separate [render groups](../packages/client/src/match/screen.ts) so a change in depth order does not rebuild static terrain.

The terrain revision tells the renderer when to refresh the ground. Shore tiles and bridge edges follow neighboring connections. The minimap and HUD can refresh less frequently than the map, with immediate updates after input. Distinguish the player’s team color from their chosen Fury. Visual effects and audio must never advance the simulation’s random stream.

### Measuring a slowdown

Add `?perf=1` to a local game URL, start a match and inspect `window.ns.perf()` in the console. The [monitor](../packages/client/src/match/perf.ts) separates frame time, simulation, AI, pathfinding, renderer synchronization, rendering and draw calls. Compare a quiet opening with a crowded battle. Check the tail of the distribution as well as the median.

If simulation time is stable while rendering gets slower, inspect terrain invalidation, depth sorting and draw calls first. For a simulation change, compare final hashes on identical inputs before interpreting timings. Historical [rendering measurements](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/animation-results.md) and [performance notes](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/perf-review.md) describe particular machines and workloads.

## Data, language and offline play

[Vite](../packages/client/vite.config.ts) derives browser data from [the source tables](../data/) in development and production. It selects mission maps and definitions, builds the campaign in both languages and emits the sprite data the client uses. Treat generated files as disposable.

The [page builder](../packages/client/seo.ts) produces the Ukrainian root page, English `/en/` page and both policy pages. On first visit, the root chooses Ukrainian if the browser lists it, otherwise English. The English page starts in English. A saved preference takes precedence on later visits. Localized labels stay out of shared world state.

The [offline build](../packages/client/offline.ts) supplies a content-versioned file list to the [service worker](../packages/client/sw.js). After a successful cache fill, missions and skirmishes can run offline. Large media such as the intro and music are excluded from the initial cache. Network matches and account sync require a connection.

## Network play

The browser connects to `/net` over WebSocket. Local development can override the address through [the local URL](development.md#try-a-network-battle). Public builds use `VITE_NET_SERVER` and ignore a URL-supplied server. A build without a configured endpoint hides network play.

1. The [hall](../packages/server/src/hall.ts) publishes available rooms and online players. The [lobby](../packages/client/src/ui/Lobby.svelte) handles invitations, chat, seats, teams and readiness. A room code identifies a room. A seat number identifies a side.
2. The host starts a countdown when the room is ready. Clients use the shared setup to construct the same starting world, including the seed, settings and sides. Spectators can follow an enabled match without controlling a seat.
3. The server validates message shapes and side ownership. It distributes ordered commands for each turn. [Lockstep](../packages/net/src/lockstep.ts) advances on received turns and allows a lagging client to catch up. The server never simulates combat.
4. Clients acknowledge their tick and report state hashes at tick zero and every 50 ticks. A mismatch produces `split` and ends the game. For a tick-zero mismatch, compare starting data first. For a later one, find the earliest checkpoint that differs.

[Room](../packages/server/src/room.ts) separates timing decisions from sockets. A player 30 ticks behind can hold up the room for up to a minute. A lost connection gets a 20-second grace period before others play on. The [client connection](../packages/client/src/match/net.ts) keeps a private seat key in the tab’s `sessionStorage`. On return, the client replays missing turns, skipping presentation during long catch-up. A full reload needs the history from the start. The server keeps a bounded command log in memory, so neither a server restart nor an arbitrarily old gap is recoverable.

## Progress and accounts

The browser keeps campaign and player progress locally. An optional account synchronizes progress over HTTP POST to `/net`. The server issues a personal code and stores its digest. A room code, reconnect key and account code have separate purposes.

[`joined`](../packages/net/src/account.ts) merges completed missions by union. It keeps the higher rank and combines Knowledge earned at that rank only. For the Altar it takes the record with more sacrifices, breaking a tie by higher level. This preserves an upgrade spent on a gift even if an older browser remembers a higher level.

[Accounts](../packages/server/src/accounts.ts) persist in SQLite if `ACCOUNTS` is set. Otherwise they live only for the process lifetime. Signing out saves progress and clears the local profile. Deleting the account leaves the browser’s progress intact. Client reports use the same endpoint and respect Do Not Track and Global Privacy Control. See [operations](deploy.md#traffic-and-privacy) for retention and recovery.

## Determinism and compatibility

Keep wall time, frame rate, translated strings and locale-sensitive sorting out of simulation decisions. Use seeded randomness and stable iteration order. Treat math functions with engine-dependent rounding carefully. A small numerical difference can change a target choice many ticks later.

| Contract | Review when changing |
| --- | --- |
| `RULES_VERSION` in [snapshot.ts](../packages/sim/src/snapshot.ts) | The outcome of a command or tick, including order and arithmetic |
| `SNAPSHOT_VERSION` in the same file | The serialized world or its interpretation |
| `REPLAY_VERSION` in [replay.ts](../packages/sim/src/replay.ts) | How initial state, frames or checkpoints are encoded |
| `PROTOCOL_VERSION` in [protocol.ts](../packages/net/src/protocol.ts) | Required messages, incompatible fields or command parsing shared with the server |

`world.snapshot()` creates a detached JSON-safe value. `World.fromSnapshot` validates it and builds a separate world. Preserve ordered definitions, players, entities, grids, counters, pending shots and random state. Rebuild derived indices and scratch storage. Events and renderer revisions are transient. [Invariant checks](../packages/sim/src/invariants.ts) cover owners, types, occupancy, carriers and cargo at snapshot boundaries.

A replay records the initial snapshot and sparse frames. Frames keep submitted commands, including rejected ones, and checkpoints every 50 ticks plus the final tick. Empty gaps are steps without commands. Playback consumes recorded AI decisions. A state hash helps locate disagreement and cannot establish whether a command was authorized.

```ts
const recorder = new ReplayRecorder(world);
recorder.step([{ t: 'movePriest', player: 1, x: 70, y: 150 }]);
const replay = recorder.export();
const restored = playReplay(JSON.parse(JSON.stringify(replay)));
```

Use the [architecture tests](../packages/sim/test/architecture.test.ts) to check update order, continuation and replay. Run [the cross-engine suite](../scripts/engines.mjs) for changes to arithmetic or ordering. It replays a reference battle and runs the computers independently under different browser locales. Investigate the first mismatch before replacing a golden hash.
