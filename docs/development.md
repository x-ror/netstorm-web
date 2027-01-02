# Development

## Run the client

Install **Node.js 26 or later** and npm. Run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. The client can run missions and skirmishes on its own. The repository includes the data and assets needed for a normal build. You can leave the local `original/` directory empty.

## Try a network battle

Leave Vite running. Open a second terminal at the repository root and run

```sh
npm run server
```

The server listens on `127.0.0.1:8787` by default. Open the Vite URL with `?server=ws://127.0.0.1:8787/net` appended. For example, if Vite chose port 5173, open <http://localhost:5173/?server=ws://127.0.0.1:8787/net>.

Choose **Network game → Create battle**, then open the invitation in a second browser profile. Mark the guest ready and start the battle as host. Separate profiles keep progress and reconnect credentials independent.

If **Network game** is missing, check the client URL first. The client accepts the `server` override only on local hosts. Deployed builds take their endpoint from `VITE_NET_SERVER` at build time. See [Network play](architecture.md#network-play).

## Choose a check

| Command | What it covers |
| --- | --- |
| `npm run check` | Lint, formatting, TypeScript, workspace tests, a production client build and a size report |
| `npm test` | Workspace tests, including local server connections. Allow loopback sockets |
| `npm test -w @netstorm/sim` | Simulation tests only |
| `npm run build` | Client output in `packages/client/dist/` |
| `npm run build:server` | Server bundle in `packages/server/dist/battles.mjs` |
| `npm run test:browser` | Production client in Chromium, including replay |
| `npm run test:engines` | Replay and independent simulation in Chromium, Firefox and WebKit |

Run `npm run check` before committing. The size report is informational. For the browser suites, install the Playwright browsers once. On a Linux runner that also needs system libraries, add `--with-deps` to the install command.

```sh
npx playwright install chromium firefox webkit
npm run test:browser
npm run test:engines
```

The [Check workflow](../.github/workflows/check.yml) runs on pull requests and pushes to `main`. For a rules change, read [Determinism and compatibility](architecture.md#determinism-and-compatibility) before updating any expected hashes.

## Reproduce a performance or AI issue

Keep the seed, map, sides and duration fixed across runs. Record the runtime and hardware alongside any timing. A result from software WebGL is useful for comparisons on that machine.

| Command | Question |
| --- | --- |
| `npm run benchmark` | How does target selection compare with the baseline? |
| `npm run perf:stress` | Where does a crowded simulation spend its time? |
| `npm run perf:render` | How much work does the browser do per frame? |
| `npm run ai:arena` | What happens when two computer players meet on several seeds? |

For a single opponent against an idle side, use `SEEDS=7 IDLE=1 MINUTES=30 npm run ai:arena`. The [arena script](../scripts/ai-arena.ts) lists options for ranks, teams, resources and maps. Compare income, bridge progress and captures as well as wins. A stalled match can expose a problem long before the final score does.

## Edit text and data

- Keep interface keys in [English](../packages/client/messages/en.json) and [Ukrainian](../packages/client/messages/uk.json) in sync. Paraglide generates the message functions. Edit the catalogs directly.
- Mission and encyclopedia text lives in [data/](../data/). Vite generates the files the browser loads. Changes under `dist/` disappear on the next build.
- If the title art or social card text changes, run `node scripts/social-cards.mjs` and inspect both languages and both aspect ratios.
- The [reference texts](reference/) and local `original/` directory serve different purposes. The former preserve the original Help and messages. The latter holds untracked materials used to verify measurements. Keep private source material out of commits.

## Style and commits

`npm ci` installs Husky through the `prepare` script. The pre-commit hook runs Biome on staged source files. Markdown, generated data, public assets and build output need separate review.

The [style sheets](../packages/client/src/styles.css) name classes by BEM: `block__element--modifier`. Style a class. Use an id only to find an element from a script. The sheets are in three cascade layers, `base`, `shared` and `screens`, and a later layer wins whatever the selector. Mix a shared block such as `button` or `sheet` with an element of the screen that places it. Keep the media queries of a class inside its rule. Use the colors and sizes declared in [base.css](../packages/client/src/styles/base.css).

Use `npm run lint:fix` for safe fixes and `npm run format` for formatting. The [Biome configuration](../biome.json) and [blank-line rule](../scripts/blank-lines.js) define the style. Leave a blank line around control-flow blocks and between methods. Name constants that explain a game value. Document any narrow lint suppression where it applies.

Write a Conventional Commit such as `fix(client): keep the bridge preview visible on touch screens`. The scope is optional. The commit hook checks the message, and CI checks the pull request range or the latest push.

```sh
npm run lint:commits -- --last
npm run lint:commits -- --from origin/main --to HEAD
```

See [Deployment](deploy.md) before merging a server or protocol change. Publishing the client and replacing the battle server are separate operations.
