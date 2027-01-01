# NetStorm Web

This browser game has a deterministic TypeScript simulation, a PixiJS and Svelte client, a shared network protocol and a WebSocket battle server.

## Before editing

- Start with the [documentation index](docs/README.md), [architecture](docs/architecture.md) and [open work](docs/TODO.md).
- Read [Game rules](docs/game-rules.md) before changing the simulation. Update the relevant rule and its evidence in the same commit.
- Search [the original reference texts](docs/reference/) for specific terms. Preserve these files unchanged. Check values against the original unit data when available. Label estimates and unresolved discrepancies explicitly. A fan wiki or a prototype constant is insufficient evidence.
- The local `original/` directory is outside Git. Original unit files live in `original/extracted/d/*.type`. The original configuration and patch notes can help explain differences between versions. Keep extracted material out of commits.

## Simulation contracts

Use `World.rng` for simulation randomness. Keep wall time, frame timing and `Math.random()` out of the rules. Apply player and computer actions through commands. Preserve stable iteration order.

Review `RULES_VERSION` for behavior changes and `SNAPSHOT_VERSION` for changes to serialized state in [snapshot.ts](packages/sim/src/snapshot.ts). Recheck the expected hashes in [architecture.test.ts](packages/sim/test/architecture.test.ts) and explain any change before accepting it. A network protocol change also needs a [server release](docs/deploy.md).

## Verification

- Run `npm run check` before committing. It checks style, formatting, types, tests, the client build and its size.
- Use `npm test` for a faster pass through the workspace tests and `npm run test:browser` for the Chromium smoke test.
- Run `npm run test:engines` after changing simulation arithmetic. Review the first divergent tick if the engines disagree.
- Follow [Development](docs/development.md) for local setup, Biome conventions and Conventional Commits.
