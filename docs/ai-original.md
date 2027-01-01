# Mission AI

A computer player in a mission can sit on thousands of Storm Power while a single cannon wears down the player’s Temple. In *Fragile Fortune*, that happened in both the original and the browser game. The opponent had money but no usable straight bridge ends. Before treating a pause as a bug, check the mission settings, the move clock and the available sites.

[Mission AI](../packages/sim/src/ai/original.ts) follows the behavior of NetStorm 10.82. The original mission designers tuned their scenarios around that opponent. Skirmishes use a [separate planner](../packages/sim/src/ai/skirmish/turn.ts). The observations below come from the original `ai.cpp` routines (`FUN_00404c00` through `FUN_00411f00`) and comparisons with the running game.

## Read the mission header

Common `ai…` values apply to all computer sides. An `aiN…` entry overrides a value for side N. Difficulty can change the opening balance, pace and goals even when two missions use the same map.

| Setting | Meaning |
| --- | --- |
| `aiTimeBetweenMoves` | Seconds after a successful move, normally 3 when absent |
| `aiCollectors` | Desired transports, normally 3. Before the first geyser connection, the normal target is one |
| `aiGeyserAttachments` | Geyser connections to seek before the enemy, normally 1 |
| `aiMoneyRechargeRate` | Storm Power per second below the income ceiling |
| `aiNEnemy` | Preferred opponent of side N |
| `aiAbility` | Individual switches for collection, building, capture, targeting and sacrifice |
| `aiBridgeDrawRate` and `aiStuffRefreshRate` | Delay before the next bridge piece and next unit of a type |
| `aiSalvageChance` | The original mission opponent does not salvage |
| `aiColor` | Ignored by the web client |

In *Vicious* and *Surrounded!* the player starts with a Priest alone. Enemy sides wait without earning income until the first Temple **finishes**. They wake together and stay awake if that Temple later falls (`FUN_0040c040`).

## One move at a time

The opponent takes the first available action below and restarts its clock. If no action succeeds, it keeps looking. When it has lost its own Temple, rebuilding takes precedence.

| Priority | Action | Original routine |
| --- | --- | --- |
| 1 | Buy a transport. Prefer known alternatives to the Golem and give flying transports twice the weight. A fallen enemy Priest can trigger an emergency purchase. | `buyCollector` |
| 2 | Fill a Workshop slot or upgrade a full Workshop that still has types to produce. The upgrade check requires enough carriers and 800 Storm Power. | `FUN_0040b450` |
| 3 | Put the Priest to work. The start of construction counts as the move, so time spent walking matters. | `FUN_0040d840` |
| 4 | Place a unit at a site found by the current search. | `FUN_0040edf0` |
| 5 | Lay a bridge piece from a full hand of six. | `FUN_00410cf0` |

[Transport orders](../packages/sim/src/ai/original/carriers.ts) cost no move, but they come last (`FUN_0040e000`). A purchase, slot assignment or placement can therefore leave carriers waiting. In *Breaking Through!* filling the opening slots delayed the first rescue flight by 16 seconds. In *Guard My Back*, repeated Whirlibase placements delayed deliveries for about two minutes.

The original searches roughly 1,800 cells per frame for one unit type and facing (`FUN_0040ab90`). A pass took 0.3–0.6 seconds in the measured games. The browser implementation models the search delay in ticks and does the calculation in a worker. It can lay a bridge while the next type or facing is still under consideration.

## Spending and income

- Until the required Workshops are in place, unit placement and exploratory bridging reserve the price of the most expensive known unit plus 800 Storm Power.
- Passive income stops at the price of the most expensive known unit plus 1,800 (`FUN_0040b6f0`). During a mission, a carrier holding this side’s Priest or its enemy’s Priest can trigger an immediate top-up to that ceiling (`FUN_0040b680`).
- An emergency flying transport can take the balance below zero. In *The Noose*, a side with 300 bought a balloon for 1,000 and collected the fallen Priest 16 seconds later.
- The original charged the computer twice for a Workshop upgrade in *Save The Island!* and *Thundering Power!*, once at each end. A human player paid once in *Dissolved Alliance!*. The observation is stronger than the explanation, which remains uncertain.
- Typical mission settings replenish a bridge slot and refresh a unit type in one second each. A player’s usual unit cooldown is eight seconds.

## Bridge targets

[Bridge selection](../packages/sim/src/ai/original/bridges.ts) follows `FUN_0040b7a0`. The first applicable goal wins.

1. Connect the nearest geyser to the Temple until the attachment target is met. At 12,000 Storm Power, the opponent can skip directly to the enemy.
2. Connect the enemy island unless `!ATTACH_TO_ENEMY_ISLAND` forbids it.
3. Approach a promising weapon site that lacks energy.
4. If the reserve allows it, explore near existing buildings. The allowance starts at three pieces and grows by three per Temple, Workshop, Generator or Outpost.
5. Try another geyser. A geyser that cannot be approached with the available pieces is set aside for 140 seconds.

The search spirals from the bridge head and considers up to five open ends. For each piece, rotation and attachment, it scores the far end by distance to the goal. A sideways end adds four with a minimum score of six. Backward ends are discarded. The lowest score wins, ties use seeded randomness and the winning end becomes the next head (`FUN_004101d0`, `FUN_00407ab0`, `FUN_00407430`).

## Units and facing

[Placement](../packages/sim/src/ai/original/units.ts) starts at straight ends with three clear cells ahead. Once the required Workshops stand, the opponent also considers connected friendly and allied ground. It suspends placement while the Priest is walking to a construction site.

The search cycles through types and four facings. It takes the first combination with a positive score and chooses among its best sites. A cooldown can make the opponent wait for the selected type. An unaffordable type sends it on to the next one.

- **Weapons** favor valuable structures, air bases and carriers with captives. An attacker that has damaged the base gets extra weight. An existing focus target receives another 50 unless `!CONCENTRATE_FIRE` is set (`FUN_0040a0b0`).
- **Generators** favor a site short of energy within 22 cells along an axis. The fallback considers eight positions around the islands unless `!ENCIRCLE_ENEMY_ISLAND` is set (`FUN_00409f80`, `FUN_0040b1b0`).
- **Blockers** intercept an uncovered enemy firing line (`FUN_0040a360`).
- **Repeat placement** reuses a successful type and facing with probability 0.3, rising to 0.8 against an attacker that hit the base. `!REPEAT_SUCCESSFUL_DROPS` disables this (`FUN_0040aeb0`).

## Priest and transports

A wounded [Priest](../packages/sim/src/ai/original/priest.ts) heads for the Temple. With a captive en route, the Priest builds an Altar and performs the sacrifice once the captive is chained, unless `!SACRIFICE_ENEMY_PRIEST` forbids it. The next priorities are the Temple, Workshops, collection and returning home. Construction starts are at least ten seconds apart.

The opponent plans one Workshop per five known units of a Fury, cheapest first. It favors home ground far from the enemy Temple (`FUN_00406f00`). A Priest can help collect crystals when carriers are scarce unless `!USE_PRIEST_TO_COLLECT` is set.

Mission transports wait for orders at each end of a delivery. In *Master of Whirligigs*, a six-second move interval produced deliveries 12–24 seconds apart despite the short route. `!COLLECT_STORM_POWER` disables collection. Losing a carrier on the way to a geyser can disqualify that geyser unless `!STOP_COLLECTING_FROM_DANGEROUS_GEYSERS` is set.

Up to two ground carriers or one flyer pursue a fallen enemy Priest. A lost carrier delays the next attempt by 30 seconds. `!CAPTURE_ENEMY_PRIEST` suppresses attempts entirely.

## Regression examples

Run the same mission with an idle human player. Compare the opening sequence, targets and timing before comparing individual cells. The computer has its own seeded random stream, so tied choices can differ.

| Mission | Original observation | Browser observation |
| --- | --- | --- |
| The War Begins! | A piece every 6 s, connected by 15 s | Same pace, connected by 18 s |
| Save The Island! | Two slots, upgrade, Sun Workshop, then geysers at (93,94), (132,105), (124,87) | Same order and cells |
| Thundering Power! | Five opening bridges, Generator at (122,118) | Same bridges in a different order, same Generator site |
| Guard My Back | First side had 13, 13, 16, 22, 30 buildings | 13, 13, 17, 23, 28 |
| Breaking Through! | 41, 41, 42, 46, 50 buildings | 41, 41, 42, 45, 51 |
| Enemy Territory, side 3 | 39, 40, 42, 43, 43 buildings | 40, 41, 42, 42, 42 |
| Master of Whirligigs | 9, 9, 11, 16, 18 buildings | 9, 10, 13, 16, 18 |
| Run for It! | 11, 11, 12, 16, 19 buildings | 11, 11, 13, 18, 21 |
| Dissolved Alliance! | Temple fell at 182 s | Temple fell at 179 s |
| Fragile Fortune | Temple fell after 8–9 minutes | Temple fell at 458 s |

Building counts were sampled at 1, 30, 60, 120 and 180 seconds. Use these historical comparisons to spot changes in pacing. Individual runs can vary. See the [mission AI tests](../packages/sim/test/original-ai.test.ts) for executable expectations. The original’s non-mission routines for salvage, Outposts and Workshop placement fall outside this opponent’s scope.
