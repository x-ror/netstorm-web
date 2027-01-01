# Game rules

This is the working reference for [the simulation](../packages/sim/src/). It describes the behavior a player can rely on, the evidence behind it and the places where the web game makes its own choices. A second is ten simulation ticks. Distances are in map cells and prices are in Storm Power (SP).

[Priests](#the-high-priest) · [Economy](#storm-power-and-transport) · [Bridges](#bridges) · [Construction](#construction-and-energy) · [Combat](#combat) · [Spells](#spells) · [Maps](#islands) · [Missions](#campaign-and-mission-scripts) · [Settings](#battle-settings)

## Reading the evidence

**Help** and **Tell** refer to line numbers in the preserved [Help](reference/help.english.txt) and [messages](reference/tell.english.txt) from NetStorm 10.82. Some Help sections describe older balance settings. Use the later text where revisions disagree. For values missing from a card or contradicted by a measurement, check [unit data](../data/units.json), [normalized definitions](../packages/sim/src/defs.ts) and [simulation constants](../packages/sim/src/state.ts).

The [research notes](#research-notes) link to the detailed comparisons, original routine identifiers and observations behind this guide. Keep those observations distinct from defaults chosen for the web game. When a rule changes, update its explanation and add a test for the boundary that matters.

## The High Priest

A Priest builds, carries crystals, acquires spells and performs sacrifices. Ordinary attacks can reduce a Priest to 1 HP. Only a sacrifice removes the Priest from play.

| State | Consequence |
| --- | --- |
| Standing | The Priest can walk, work and carry cargo. Damage interrupts prayer. |
| Below half health | The Priest falls, stops moving and drops a carried crystal. At exactly half health the Priest can stand. |
| Carried or chained | The Priest is off the board for ordinary targeting. The carrier or Altar can still be attacked. |
| Released | The Priest returns to play at full health. A destroyed carrier or Altar can therefore rescue a captive. |

A normal Priest has 100 HP. In numbered tutorials both sides have 25 HP. Each healing pulse restores the integer part of maximum HP divided by six. That gives 16 or 4 HP respectively every eight seconds. Without a Temple, a pulse that would bring a fallen Priest back to their feet is withheld. Destroying the Temple can therefore leave a Priest vulnerable to capture.

Help 34–42, 1012–1041 and 1228 describe the abilities. The threshold and pulse timing follow the measured behavior in [priest.ts](../packages/sim/src/rules/priest.ts).

### Capture and sacrifice

1. Send an empty transport to a fallen enemy Priest. A Priest cannot pick up another Priest, and a transport cannot carry its own Priest. The carrier can take a captive before an Altar exists.
2. Deliver the captive to an available friendly Altar. An allied Altar works too. Each holds one captive. If the destination disappears, the transport can keep its prisoner.
3. Order the Altar owner’s Priest to the occupied Altar. In multiplayer, the first 120 seconds prohibit starting the sacrifice. Capture and delivery can happen earlier.
4. Protect the Priest through five runes. Each has a position, a call and a growing sign. Leaving during the call interrupts it. Once the sign starts growing, it can finish independently. Immobilizing the officiating Priest during the ritual can free the captive.
5. After the fifth rune, the final sequence takes about 8.8 seconds. Enemy action can no longer interrupt it. The owner can still cancel by salvaging the Altar.

In a recording of *The War Begins!* the runes appeared about 14, 29, 44, 59 and 75 seconds after the order. The Altar disappeared at 83 seconds and the mission message appeared at 87. Walking time affects the result. The **web game** lets the Priest finish a rune from the current position at the Altar when the next position is unreachable. This fallback is a design choice.

Help 48–89 and 983–998, Tell 2860–2866. See [capture](../packages/sim/src/rules/capture.ts), [ritual](../packages/sim/src/rules/ritual.ts) and [sacrifice tests](../packages/sim/test/sacrifice.test.ts).

### Rewards and victory

In the campaign, a sacrifice grants 5,000 SP. Mission scripts can impose other objectives. In multiplayer the gift can be 5,000 SP, a new unit at the Altar’s current level or an Altar upgrade. Available units can come from any Fury. A level I Altar can be upgraded twice. An upgrade keeps the Altar and takes 5.4 seconds. Every other gift consumes the Altar and resets its stored level to I. The gift defaults to SP after 15 seconds. A player with complete Knowledge can advance in rank and begin collecting Knowledge again.

Losing a Priest leaves the side’s buildings and economy active while the battle continues. An allied victory can still benefit that player. The battle ends when no two sides with living Priests are enemies.

- **Alliances** require agreement from both players and can be broken only when the match allows it. Allied sides cannot fire on one another, steal each other’s cargo or capture each other’s Priests.
- **Sending SP** transfers up to the sender’s available balance to another side if enabled. The recipient’s income multiplier does not increase the transfer.
- **Draws** require all connected human players with living Priests to agree. A new vote restarts the one-minute window. Campaign missions have no draw vote.

Help 330–332, 987–995 and 2687–2692. See [alliances](../packages/sim/src/rules/alliance.ts), [draws](../packages/sim/src/rules/draw.ts) and [the end of a match](../packages/client/src/match/ending.ts).

## Storm Power and transport

A default geyser starts with 3,000 SP. Each crystal is worth 200 SP, so a fresh geyser can supply 15 standard loads. The geyser loses stock on pickup. The player receives SP on delivery. The first campaign mission and the original option table support 3,000 despite the lower value in `geyser.type`.

A collection order sends a carrier back and forth between the geyser and a Temple or Outpost. Collection needs a Temple. Carriers can cross hostile ground and mine reachable enemy geysers. When a source runs dry, a carrier looks for another stocked source it can reach. A direct movement order replaces the collection route and preserves cargo. Mission AI issues each leg separately.

| Carrier | Detail that affects play |
| --- | --- |
| Golem | A broken route can send it over the end of a bridge. Other ground carriers stop. |
| Bulf | Can carry two crystals for 400 SP, drops one at a time and resists air attacks. Turning takes time. |
| Crystal Crab | Can stun and rob an enemy carrier of crystals or a captive. Another Crab is exempt. An idle Crab or Priest will seek safety on a failing bridge. |
| Sail Skater | Pays a turning delay, which matters on winding routes. |
| Balloon, Air Ship, Cloud Floater | Fly across gaps. Climbing and landing each take `4 / speed` seconds. They must land to cast. The Cloud Floater can evade shots. |

A carrier cannot take a Priest while carrying crystals. Dropped crystals can be recovered where ground supports them. A picked-up spell occupies a separate slot and can be replaced.

Help 1235–1256, 1581–1598, 1659–1691, 1839, 1923–1949, 1959–2004 and 2267–2272. See [movement](../packages/sim/src/rules/movement.ts), [cargo](../packages/sim/src/rules/carrying.ts) and [transport tests](../packages/sim/test/transports.test.ts).

### Where new geysers come from

The share of a lost unit’s value that nobody receives goes into the geyser pool. Spell costs also feed it. The respawn setting scales recycled resources. Starting geysers, new geysers and periodic grants to players are separate settings.

| Placement | At each interval |
| --- | --- |
| None | No new geysers |
| Traditional | Place a geyser at a random eligible site when the pool can fund it |
| Balanced | Place a pair across the map when the pool covers both |
| Synced | Fund all 16 zones together, then place one in each |
| Timed | Place one away from home islands regardless of the pool |

Missions with `moreGeysers` check the pool every 30 seconds. Resource injections give each side a grant after the first full interval. See [geyser rules](../packages/sim/src/rules/geysers.ts) and [tests](../packages/sim/test/geysers.test.ts).

## Bridges

A completed Temple supplies pieces for free. By default it tries to refill one empty slot every second. The timer runs even when the hand is full. Other pieces keep their slots when one is played. A fresh piece is cracked. Wait six seconds in the window and it becomes normal. Hard bridge comes from a map or a spell.

A piece can occupy sky only. Its open ends must fit the links on the cells they meet. A straight section accepts a connection at either end. Touching its side creates no junction. Rotation changes the link directions. Mirrored shapes have separate entries. An attachment needs a continuous connection to an eligible source. Edge Farms obstruct shore connections.

The first player to connect a geyser islet claims it. Two touching islets still require separate connections. A unit placed beyond an open end creates its own islet, which can anchor another bridge. The bridge cells themselves remain a route for movement.

Help 535–557 and 2254, Tell tips 6 and 13. See [placement](../packages/sim/src/rules/bridges.ts), [walkable connections](../packages/sim/src/spatial/footing.ts) and [bridge tests](../packages/sim/test/bridges.test.ts).

### Wear and collapse

Every ten seconds the [wear scan](../packages/sim/src/rules/bridge-decay.ts) checks open ends. A normal loose end starts a countdown of seven on its first scan and typically lasts about 80 seconds. A cracked piece starts at four and lasts about 40 seconds. A bridge connected at both ends avoids ordinary wear. A small detached component of fewer than five cells can fall even if its cells are hard.

When a bridge-built unit is destroyed or salvaged, its islet falls. A straight link can become a jagged end. Within two cells of the unit’s center, normal bridge cracks and cracked bridge falls. Hard bridge resists ordinary shaking. An idle Priest or Crystal Crab looks for a safe cell when the wear counter reaches five or less.

### Piece weights

The [draw routine](../packages/sim/src/rules/economy.ts) chooses by relative weight. A duplicate in the hand triggers a redraw for each match. The single block has zero weight because it is scheduled. If absent, it appears every third draw into the last free slot or every fifth draw into another slot. The draw after a single into the last slot favors a missing domino.

The following table shows occupied cells only. For the actual connection masks, see `CANONS` and `BRIDGE_SET_WEIGHTS` in [state.ts](../packages/sim/src/state.ts). In the source format `J` and `K` are straights, `F–I` corners, `B–E` junctions and `A` a cross.

<details>
<summary>All 46 shapes and their draw weights</summary>

| ID | Shape | Cells | Standard | Traditional | Simplified | Crazy |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | `#` | 1 | 0 | 0 | 0 | 0 |
| 1 | `#`<br>`#` | 2 | 600 | 30 | 30 | 1 |
| 2 | `#`<br>`#`<br>`#` | 3 | 200 | 10 | 0 | 1 |
| 3 | `#`<br>`#`<br>`#`<br>`#` | 4 | 40 | 4 | 0 | 1 |
| 4 | `##`<br>`.#` | 3 | 160 | 8 | 0 | 1 |
| 5 | `#.`<br>`##`<br>`#.` | 4 | 1950 | 90 | 75 | 1 |
| 6 | `#.`<br>`##`<br>`#.` | 4 | 50 | 0 | 15 | 1 |
| 7 | `##.`<br>`.##` | 4 | 10 | 0 | 0 | 1 |
| 8 | `.##`<br>`##.` | 4 | 10 | 0 | 0 | 1 |
| 9 | `#.`<br>`#.`<br>`##` | 4 | 80 | 4 | 0 | 1 |
| 10 | `.#`<br>`.#`<br>`##` | 4 | 80 | 4 | 0 | 1 |
| 11 | `#..`<br>`###`<br>`.#.` | 5 | 850 | 40 | 30 | 1 |
| 12 | `#..`<br>`###`<br>`.#.` | 5 | 50 | 0 | 10 | 1 |
| 13 | `..#`<br>`###`<br>`.#.` | 5 | 850 | 40 | 30 | 1 |
| 14 | `..#`<br>`###`<br>`.#.` | 5 | 50 | 0 | 10 | 1 |
| 15 | `#.`<br>`#.`<br>`#.`<br>`##` | 5 | 10 | 2 | 0 | 1 |
| 16 | `.#`<br>`.#`<br>`.#`<br>`##` | 5 | 10 | 2 | 0 | 1 |
| 17 | `##..`<br>`.###` | 5 | 0 | 0 | 0 | 1 |
| 18 | `..##`<br>`###.` | 5 | 0 | 0 | 0 | 1 |
| 19 | `#..`<br>`###`<br>`#..` | 5 | 300 | 20 | 0 | 1 |
| 20 | `.##`<br>`##.`<br>`.##` | 6 | 40 | 5 | 0 | 1 |
| 21 | `..#`<br>`..#`<br>`###` | 5 | 0 | 0 | 0 | 1 |
| 22 | `..#`<br>`.##`<br>`##.` | 5 | 0 | 0 | 0 | 1 |
| 23 | `.#.`<br>`###`<br>`.#.` | 5 | 1 | 0 | 0 | 1 |
| 24 | `#.`<br>`##`<br>`#.`<br>`#.` | 5 | 300 | 10 | 10 | 1 |
| 25 | `#.`<br>`#.`<br>`##`<br>`#.` | 5 | 300 | 10 | 10 | 1 |
| 26 | `.##`<br>`.#.`<br>`##.` | 5 | 60 | 2 | 0 | 1 |
| 27 | `##.`<br>`.#.`<br>`.##` | 5 | 60 | 2 | 0 | 1 |
| 28 | `##`<br>`#.`<br>`##`<br>`#.` | 6 | 1 | 0 | 0 | 1 |
| 29 | `#.`<br>`##`<br>`#.`<br>`##` | 6 | 1 | 0 | 0 | 1 |
| 30 | `.##`<br>`.#.`<br>`.#.`<br>`##.` | 6 | 20 | 2 | 0 | 1 |
| 31 | `##.`<br>`.#.`<br>`.#.`<br>`.##` | 6 | 20 | 0 | 0 | 1 |
| 32 | `..#`<br>`###`<br>`.#.`<br>`.#.` | 6 | 40 | 10 | 0 | 1 |
| 33 | `#..`<br>`###`<br>`.#.`<br>`.#.` | 6 | 40 | 0 | 0 | 1 |
| 34 | `#..`<br>`#..`<br>`###`<br>`.#.` | 6 | 40 | 10 | 0 | 1 |
| 35 | `..#`<br>`..#`<br>`###`<br>`.#.` | 6 | 40 | 0 | 0 | 1 |
| 36 | `##`<br>`#.`<br>`##` | 5 | 0 | 1 | 0 | 1 |
| 37 | `###`<br>`.#.`<br>`.##` | 6 | 0 | 0 | 0 | 1 |
| 38 | `.##`<br>`.#.`<br>`###` | 6 | 0 | 0 | 0 | 1 |
| 39 | `.#.`<br>`.##`<br>`##.`<br>`.#.` | 6 | 10 | 0 | 0 | 1 |
| 40 | `.#.`<br>`##.`<br>`.##`<br>`.#.` | 6 | 10 | 0 | 0 | 1 |
| 41 | `.#.`<br>`##.`<br>`.#.`<br>`.##` | 6 | 5 | 0 | 0 | 1 |
| 42 | `.#.`<br>`.##`<br>`.#.`<br>`##.` | 6 | 5 | 0 | 0 | 1 |
| 43 | `.#.`<br>`.#.`<br>`##.`<br>`.##` | 6 | 5 | 0 | 0 | 1 |
| 44 | `.#.`<br>`.#.`<br>`.##`<br>`##.` | 6 | 5 | 0 | 0 | 1 |
| 45 | `#.#`<br>`###`<br>`#.#` | 7 | 0 | 0 | 0 | 1 |

</details>

## Construction and energy

A valid site needs suitable ground, a route from the appropriate source, the required energy and enough SP. Site validation and execution share the same [building rules](../packages/sim/src/rules/building.ts). Check [site restrictions](../packages/sim/src/rules/sites.ts) before changing preview behavior.

- A Priest walks to the site of a Temple, Workshop or Altar. Construction takes ten seconds after arrival. Abandoning a site before work begins returns its cost. Once construction starts, the building can finish on its own.
- Other units receive a Storm Power stream that travels at 12 cells per second. They form 0.6 seconds after it arrives. A newly completed structure moves eligible occupants out of the interior of its footprint.
- Workshops and transports need room away from the island edge. A Residence reserves its 4 × 4 footprint. Connected neutral and allied ground can support construction. A hostile Temple or Outpost claims the island against opposing builders.
- In multiplayer, an **Outpost** can claim an eligible island, receive crystals and provide a local origin for bridges and production.

Help 768–769, 1029–1036, 1226–1237, 1480–1481, 1528–1530 and 2285–2303. See [construction](../packages/sim/src/rules/construction.ts) and [Outpost tests](../packages/sim/test/outpost.test.ts).

### How energy is counted

Energy is a placement requirement. A source can support many units. Completed friendly and allied sources count. A human Temple supplies two units of its Fury, a computer Temple supplies one and a Generator supplies one. The site check compares the distance between centers against the source radius plus half the footprint diagonal. The default radius is 30 cells, measured from the range markers of a Rain Temple and Generator.

| Requirement | Example |
| --- | --- |
| `w`, `r` or `t` | One Wind, Rain or Thunder source of the specified kind |
| `s` | One available energy of any kind. A Sun Generator can fill this slot |
| Level I | One matching icon |
| Level II | One matching icon plus one of any kind. A Thunder Cannon needs `ts` |
| Level III | Two matching icons plus one of any kind |
| Generator or Outpost | One of any kind |

Sun units use the flexible icon. For mixed requirements, the [energy check](../packages/sim/src/rules/energy.ts) reserves matching sources and uses Sun for a flexible slot first. See Help 812–813, 1069–1070 and 1499–1501, and Tell 2651.

### Workshops and Knowledge

A multiplayer player begins with the Golem, Disc Thrower, Sun Cannon, Stone Tower and Sun Generator. The Temple provides Golems. The Outpost and the Priest’s basic prayer have separate access. Mission headers specify their own Knowledge.

Knowing a unit makes it eligible for a matching Workshop. Assigning a type occupies a permanent slot in that Workshop. A new Workshop has two slots. Each of up to three upgrades adds one slot after 15 seconds. An upgrade costs the price of that Workshop, 600 SP for Sun or 800 SP for a Fury. Losing the Workshop removes its slots. A second Workshop with the same assignment can keep production available.

Unit Rate controls when a type becomes available again after placement. The default is eight seconds. This timer is independent of the time the new unit takes to form.

Help 1127–1211, 1266–1272 and 1518–1570. See [workshops](../packages/sim/src/rules/workshops.ts) and [production tests](../packages/sim/test/ai-production.test.ts).

### Values from the original unit cards

Some fields are missing from the raw definitions. For example, the Golem’s card shows a cost of 400 SP, which [the definition loader](../packages/sim/src/defs.ts) supplies when the field is absent. These four readings come from the original game’s unit information screens.

| Unit | HP | Range or speed | Damage per second | SP | Energy |
| --- | ---: | --- | ---: | ---: | --- |
| Sun Cannon | 600 | Range 22 | 16 | 400 | 1 flexible |
| Golem | 50 | Speed 1.8, instant turns | — | 400 | 1 flexible |
| Whirligig | 50 | Range 35, speed 2 | 15 | — | None |
| Whirlibase | 400 | Range 35 | — | 400 | 2 flexible |

## Combat

### Range

A target occupies its footprint plus the rows above it specified by `height`. Measure from the gun to this hit area. The sprite’s transparent border has no effect. A carrier in flight rises up to four cells north of its ground position in targeting coordinates.

- Archers and anti-air guns use a circle measured to the nearest edge of the target. A Crossbow also requires a target within 30° of its facing.
- Cannons fire along a row or column at barrel height. East and west use the top row of the footprint, two rows higher for the Thunder Cannon. Sun Cannons turn automatically. Ice and Thunder Cannons keep the direction chosen at placement.
- A Disc Thrower has a separate air range of 12 and an air damage rate of 24. The Vander Tower targets air only.

See [range geometry](../packages/sim/src/rules/reach.ts) and [combat tests](../packages/sim/test/combat.test.ts). Help 755–776, 1602–1606, 1648–1653, 1699–1702, 1778–1779, 1818–1821 and 1910–1914 provide the player-facing rules.

### Target selection and impact

An idle gun checks again after 0.4–0.6 seconds. It favors the nearest eligible target, with priority for attack flyers where applicable. It holds a valid target even if a closer unit appears. A completed or regrown blocker that actually intervenes can draw fire. A fallen Priest at 1 HP is left alone.

A gun turns, plays its firing sequence and waits for its next shot. The simulation and renderer share [weapon timing](../packages/sim/src/rules/guns.ts). A Thunder Cannon charges for 3.5 seconds. An Ice Cannon fires 17 shots in four seconds and rests for six. The Disc Thrower winds up before release.

Projectiles normally travel 20 cells per second, or 35 for Crossbow bolts and discs. A shot already in flight can outlive its gun and follow a moving target. For archers and cannons the rate on the card is damage **per second**. The interval between hits affects the damage of each hit. Ice ricochets are separate shots dealing 12 each. See [aiming](../packages/sim/src/rules/aiming.ts), [shots](../packages/sim/src/rules/shots.ts) and [damage tests](../packages/sim/test/damage.test.ts).

### Barriers and blockers

| Defense | What it stops |
| --- | --- |
| Sun Barricade | A horizontal or vertical field between posts blocks enemy fire while friendly shots pass through |
| Acid Barricade | Dissolves enemies in the strip between posts. Projectiles pass through |
| Arc Spire | Strikes grounded enemies between posts, with extra damage to large structures |
| Wind Tower | Resists attacks against its curved back. The other three sides and air attacks remain dangerous |
| Ice Tower | Regrows after destruction if its supporting islet survives. The growth animation takes about 34.7 seconds |
| Bulwark | Resists air attacks |

Help 1745–1750, 1809, 1826–1830, 1891–1894 and 1933–1939. See [fields](../packages/sim/src/rules/fences.ts), [acid](../packages/sim/src/rules/acid.ts) and [barrier tests](../packages/sim/test/barriers.test.ts).

### Air attacks

Air bases replace lost flyers. A small target can attract one attacker and a larger one up to three. A closer flyer can displace one still approaching. The game measures flight in hundredths of a cell.

- **Whirligig** attacks buildings and returns to refuel. It does not hunt carriers or Priests. Its 75-second fuel timer starts when it engages.
- **Dust Devil** damages enemies beneath it and cracks bridge cells as it passes. Help says 25 seconds and the unit data gives 28. The web simulation uses the data value and applies damage each tick at 16 per second.
- **Man o’ War** favors ground carriers, lives for a minute and gains up to 15 seconds for killing a non-shooter, capped at one minute.

Help 1622–1625, 1720–1722 and 1857 onward. See [flyer behavior](../packages/sim/src/rules/flyers.ts) and [tests](../packages/sim/test/flyers.test.ts).

### Destruction, salvage and Meltdown

A destroyed shooter deals `floor(max HP / 2) + 1` to nearby units. A Temple deals 400. The square around an even-sized Temple reaches farther north and west. A chain reaction advances one link per tick. The killer normally receives 25% of the destroyed enemy unit’s value. Attack flyers pay no reward.

Salvage avoids the explosion but can still shake bridges. The normal refund is `floor(value × 0.25 × HP / max HP)`, including Workshop upgrades. Below half health the refund falls to zero. An Altar or a regrowing Ice Tower pays nothing.

Meltdown consumes a completed Wind, Rain or Thunder Generator with more than half its HP. It damages nearby enemies and breaks vulnerable bridges. Sun Generators cannot melt down. Help 556–557, 759–773, 789 and 1638. See [damage](../packages/sim/src/rules/damage.ts) and [salvage](../packages/sim/src/rules/salvage.ts).

## Spells

A transport or Priest can acquire a spell at an Obelisk. The Obelisk disappears and the new spell replaces the old one. A spell can be cast repeatedly while the owner can pay. Storm Power leaves the balance when the order is issued. Most casts take five seconds, Heal takes two and Graviton takes one. Air transports must land first. A paralyzed carrier cannot cast.

The caster is the center of the effect and is excluded from it. Offensive effects can hit friendly units. Check the individual [effect filters](../packages/sim/src/rules/spell-effects.ts) before extending an effect to a new unit class.

| Spell | Radius | SP | Effect |
| --- | ---: | ---: | --- |
| Point Blast / Devastation / Decimation | 1 / 3 / 7 | 300 / 400 / 800 | Blast nearby targets. Temples, Workshops and Outposts take reduced damage |
| Graviton | 5 | 500 | Deal 2,000 damage to airborne targets and remove Dust Devils |
| Bridge Harden | 7 | 150 | Harden bridge cells permanently |
| Heal | 9 | 200 | Restore full HP and clear Paralysis and Invisibility, including on enemies |
| Invisibility | 7 | 1,000 | Prevent targeting and pickup for 40 seconds. Invisible blockers still intercept fire |
| Paralysis | 7 | 1,000 | Disable movement and fire for 120 seconds. The caster’s own Priests are exempt |
| Treason | 7 | 2,000 | Take eligible units, transports and bridges. Priests, Temples, Workshops and Altars are exempt |
| Bombardment | 15 | 1,100 | Roll 1–49 rocks per eligible target, each with a one-half chance of 20–49 damage |
| Thunder Strike | 15 | 1,800 | Roll 1–4 strikes per eligible target, each with a two-thirds chance of 100–499 damage |
| Thunderstorm | 15 | 2,500 | Deal 500 damage to each eligible target |
| Whirlwind / Twister / Vortex | 30 | 550 / 1,100 / 1,650 | Summon 2 / 4 / 6 Dust Devils |
| Hydra / Hydra Wave / Hydra Flood | 28 | 500 / 1,000 / 1,500 | Summon 1 / 2 / 3 Man o’ War flyers |

Prayer gives the Priest another way to obtain a spell. Taking damage interrupts the prayer. In multiplayer, the basic prayer grants a version of Devastation that costs 100 SP to cast. With the Prayer option enabled, the Priest can choose from the regular spells except Thunder Strike and Thunderstorm. Help 1015–1018 and 1312–1470. See [casting](../packages/sim/src/rules/spells.ts) and [spell tests](../packages/sim/test/spells.test.ts).

## Islands

The 256 × 256 map has 16 × 16 chunks of 16 × 16 cells each. An island description selects one of 21 chunk shapes, its origin and a seed byte. The [terrain builder](../packages/sim/src/terrain.ts) grows the ground deterministically. [Edge Farms](../packages/sim/src/farms.ts) affect actual attachment sites. Touching islands remain separate until a valid connection joins them.

### Multiplayer maps

The [archipelago generator](../packages/sim/src/archipelago.ts) distributes up to eight home islands around the map. Each home uses a two-by-two chunk shape. The seed, map size and density determine how much land grows between them.

| Mode | Layout |
| --- | --- |
| Archipelago | Home islands around a field of smaller islands |
| Home islands only (`single`) | Open sky and geysers between the homes |
| Duel | Homes closer together near the center |
| Wide Divide | A wider band of land stretching west to east |

Density ranges are 15–25% for Low, 20–30% for Medium, 25–35% for High, 35–45% for Extreme and 15–50% for Random. See [map generation tests](../packages/sim/test/generate.test.ts).

### Mission maps

[Mission setup](../packages/sim/src/mission.ts) reads [map data](../data/maps.json). Coordinates in a saved map identify the **southeast corner** of a footprint. A geyser uses the corner of its 3 × 3 islet. A saved frame can determine a unit’s facing and the connections and strength of a bridge cell.

The [map reader](../scripts/fort-maps.py) documents the original `.fort` streams. Stream 0 holds objects outside islands, stream 2 island descriptions, stream 3 type names and streams 11–30 the island objects. The 32 source maps were checked through the end of each stream. Keep the map checks in [maps.test.ts](../packages/sim/test/maps.test.ts) when changing coordinate conversion.

A Temple sets its island’s ownership and the side’s Fury. Without a Temple the island starts neutral and the menu choice supplies the Fury. A Priest saved inside a Temple footprint moves to the nearest free ground.

## Campaign and mission scripts

The [campaign reader](../packages/client/src/game/campaign-data.ts) reads `offical*` files in name order. The spelling is part of the source data. Each `$Checked` entry names a mission and the completion flags that unlock it.

| Chapter | Missions | Difficulty |
| --- | ---: | --- |
| Early Missions | 6 | Shared tutorials |
| Priest Training | 9 | Shared challenges, including a hidden route |
| Struggle For Freedom | 6 | Easy, Normal, Hard |
| A Nation Rises | 5 | Easy, Normal, Hard |
| Complete Victory | 5 | Easy, Normal, Hard |

The three main chapters contain 16 missions per difficulty. The header’s `my…` fields apply to the player, `ai…` fields to computer sides and `aiN…` fields to a particular side. Look up timing, income and ability flags in [Mission AI](ai-original.md). A mission alliance can be declared by either side’s header.

An event can open a matching page once, when no other page is open. Buttons and timeouts determine the next action. `Tell` opens another page, `DoNothing` resumes play, `MissionBegin` selects a mission and `MissionRestart` restarts it. `MissionAbort` can ask for confirmation or exit directly. `LeaveBattle` returns to the menu. Check the script before assuming that a capture, rescue or sacrifice should end a mission.

The [tutorial controller](../packages/client/src/game/tutorial.ts) tracks the six introductory lessons. Test both the intended sequence and actions taken before a prompt appears. The [campaign store](../packages/client/src/game/campaign.ts) remembers completion flags per browser. [Account sync](architecture.md#progress-and-accounts) can merge them across devices.

## Battle settings

These are the defaults for a fresh setup. A saved browser profile or a mission header can override them. See [client options](../packages/client/src/game/options.ts) and [simulation values](../packages/sim/src/state.ts).

| Setting | Choices | Default |
| --- | --- | --- |
| Bridge slots | 2, 4, 6 | 6 |
| Bridge set | Standard, Traditional, Simplified, Crazy | Standard |
| Unit cooldown | 30, 15, 8, 4 seconds | 8 seconds |
| Generator range | 14, 22, 30, 38, 46 cells | 30 |
| Kill reward | 0, 25, 50, 75, 100, 150% | 25% |
| Geyser stock | 2,000, 3,000, 4,000, 5,000 SP | 3,000 SP |
| Starting geysers | ×0, ×0.8, ×1, ×1.5, ×5 | ×1 |
| Placement | None, Traditional, Balanced, Synced, Timed | Balanced |
| Geyser interval | Off, 30, 45, 60, 120 seconds | 60 seconds |
| Geyser respawn | 80, 90, 100, 110, 125% | 100% |
| Injections | Off, 30, 60, 120, 300, 600 seconds | Off |
| Injection value | 500, 1,000, 2,500, 5,000 SP | 500 SP |
| Spells | None, Obelisks, Prayer | None |
| Sending SP / alliances / breaking alliances | On or off | On / on / off |

The default starting balance is **6,400 SP**. Help 2696 says 6,500. The game’s option table and web default agree on 6,400.

### Computer ranks

The [rank table](../packages/sim/src/ai/params.ts) distinguishes a bridge draw from a unit refresh. The income multiplier applies to earnings. The last two columns give the base passive rate and the opening bonus.

| Rank | Piece interval (s) | Unit cooldown (s) | Hand | Earnings | SP/s | Extra SP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Knight | 10 | 40 | 6 | 1× | 0 | 0 |
| Baron | 4 | 8 | 6 | 1× | 0 | 0 |
| Countess | 2 | 2 | 6 | 1× | 0 | 0 |
| Duke | 1 | 1 | 6 | 1× | 0 | 0 |
| Prince | 1 | 1 | 6 | 1.1× | 0 | 0 |
| Queen | 0.75 | 1 | 6 | 1.2× | 0 | 0 |
| King | 0.5 | 1 | 8 | 1.5× | 6 | 0 |
| Emperor | 0.25 | 1 | 10 | 1.75× | 8 | 800 |
| Immortal | 0.1 | 1 | 12 | 2.5× | 20 | 1,600 |

Knight and Baron leave fallen enemy Priests alone. Only Emperor and Immortal sacrifice a human opponent’s Priest. The web skirmish planner batches actions and uses its own spending and route priorities. The [mission opponent](ai-original.md) follows a different clock.

## Research notes

These links preserve the detailed Ukrainian research record at the revision before consolidation. Use the current code and tests for present behavior.

- [Priest, capture, alliances and economy](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L18-L91) and [recorded ritual and original unit cards](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L283-L326)
- [Construction, energy, weapons and production](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L92-L180) and [construction timing](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L539-L551)
- [Spell effects and mission triggers](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L213-L282)
- [Piece selection and connection masks](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L327-L391), [targeting and flight](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L392-L466) and [health, explosions and wear](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L616-L664)
- [Terrain, multiplayer generation and saved maps](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L467-L538)
- [Original battle options and rank comparisons](https://github.com/x-ror/netstorm-web/blob/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs/game-rules.md?plain=1#L552-L615)
