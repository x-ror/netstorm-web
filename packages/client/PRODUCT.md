# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Design for two groups in equal measure. Returning NetStorm players know where to look for a command and expect familiar behavior. First-time players need to see why a cannon stays put, how a bridge changes their options and why the Priest matters.

Mouse and keyboard on desktop and touch on tablets are equally important. Phones are a lower priority, but a battle can be played on one in either orientation.

## Product Purpose

NetStorm Web is a non-commercial browser remake of *NetStorm: Islands At War*. A player should be able to choose a mission, arrange a skirmish or meet friends in a network room, then direct the battle without losing sight of the map.

## Positioning

The [simulation](../../docs/architecture.md) follows the original game’s rules. The interface adapts those rules to modern screens and touch input. Preserve familiar art, terminology and actions. Explain a rule where a player needs it.

## Operating Context

- **Before a match**, players read briefings, inspect available units, pick a Fury and adjust the map, opponents and resources. A network host also manages seats, teams and invitations.
- **In battle**, PixiJS draws the map. Svelte panels show Storm Power, energy, time, production, selected units, the event log and the minimap. Keep threats and placement previews visible while a panel is open.
- **With an empty hand**, a right click or long press opens the unit menu. Show relevant commands, costs and unit information. A selected Priest can build, a Workshop can upgrade and a carrier can use its cargo.
- **While placing a piece**, right-click or press `R` to rotate it. On touchscreens, let the player preview, drag, rotate, confirm or cancel before committing. On a phone the panel shows one card at a time and folds to its tabs; held upright, it makes way for the placement buttons. Keep the help text consistent with [controls](src/input/controls.ts) and [hotkeys](src/input/hotkeys.ts).

## Capabilities and Constraints

- Use Svelte 5 for panels and PixiJS 8 for the map. Keep presentation models independent of the DOM and use [component contracts](src/ui/contracts.ts) at the boundary.
- Read the simulation through `WorldView`. Submit commands and let the simulation decide whether they succeed. Use the same eligibility checks for previews and placement.
- Put interface strings in both [message catalogs](messages/). Check the longer translation in context. Use the translation glossary for Ukrainian game terms.
- Keep actions in the selection panel and context menu consistent. Preserve the `data-testid` hooks used by the Chromium smoke test.

## Brand Commitments

Use **NetStorm Web** and credit Titanic Entertainment / Activision. The floating islands of Nimbus, the three Furies of Wind, Rain and Thunder, and the neutral Sun give the game its visual vocabulary. Keep side colors distinct from elemental identity. A player should be able to tell who owns an island even when several sides follow the same Fury.

## Evidence on Hand

Use the [original Help](../../docs/reference/help.english.txt), [rules](../../docs/game-rules.md) and [unit definitions](../../data/units.json) to check claims. Mission briefings and encyclopedia entries are available in both languages under [data/](../../data/). The client includes a sprite atlas, icons and sounds.

## Product Principles

1. Put a familiar command where a returning player will look for it.
2. Give a new player an explanation and a clear next action.
3. Make every essential action reachable by mouse and by touch.
4. Keep the battlefield visible and responsive.
5. Separate evidence about the original from choices made for the web client.

## Accessibility & Inclusion

Support keyboard navigation throughout the menus, show focus clearly and size touch targets for tablets. Check both languages at narrow widths. Keep instructions available without relying on hover alone.
