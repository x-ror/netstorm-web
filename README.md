# NetStorm Web

Некомерційний фан-ремейк *NetStorm: Islands At War* (Titanic Entertainment / Activision, 1997) для браузера.

```
packages/sim      — ядро симуляції: чистий TypeScript, детерміноване, без залежностей (npm test -w @netstorm/sim)
packages/client   — PixiJS-клієнт (npm run dev -w @netstorm/client)
packages/net      — протокол бою через мережу й черга ходів, спільні для клієнта й сервера
packages/server   — сервер боїв між людьми: WebSocket, кімнати за кодом (npm run server)
data/             — units.json, missions.json, forts.json — зняті з оригінального netstorm.tarc
scripts/          — smoke-browser.mjs: автоматичний browser smoke; check-size.mjs: бюджет збірки; social-cards.mjs: заставки для посилань та іконки; untarc.py: розпаковує netstorm.tarc оригінальної гри; unshp.py: дістає всі спрайти з _shapes.shp
```

Інструменти розпакування оригіналу (untarc / unshp / unfort / parse_*) і розпаковані асети — у `netstorm-extracted.zip` / у файлах проєкту.

## Стан (фаза 1 — spike)
- [x] правила: мости з випадкових сегментів, будівлі на своїй землі, лінія вогню гармат і блокери,
      радіус Disc Thrower, транспорти → кристали → Storm Power, жрець (нокаут при ≤50 % HP, захоплення транспортом, ритуал із п'яти рун → перемога)
- [x] детермінізм і хеш стану для майбутнього lockstep
- [x] модульні правила, read-only контракт клієнта, версійовані snapshot/replay
- [x] клієнт: меню сутички з брифінгом, сітка 16×11 з оригінальними тайлами й спрайтами, панель виробництва, вибір і накази, міні-карта, пауза, тач; рішення без даних оригіналу — у docs/client-decisions.md
- [ ] числа, яких немає в офіційній довідці (радіус енергії, інтервали пострілів, тривалість ритуалу), — непідтверджені, див. docs/game-rules.md
- [x] простий комп'ютерний суперник (`packages/sim/src/ai.ts`), поведінка вигадана
- [ ] форми островів із `.fort`, повітряні юніти, бар'єри, заклинання, AI за прапорцями місій, мережа

## Розробка

Потрібні Node.js 26+ і npm. Встановлення залежностей: `npm ci`.

- `npm run dev` запускає клієнт.
- `npm run check` перевіряє типи, тести, збірку та її розмір.
- `npm run benchmark` порівнює час симуляції з попереднім пошуком цілей.
- `npm run test:browser` перевіряє production-сцену в Chromium. Потрібен браузер Playwright або Google Chrome.
- `npm run test:engines` програє один бій у рушіях Chrome, Firefox і Safari й звіряє хеші. Firefox і WebKit ставить `npx playwright install firefox webkit`.
- `npm run server` запускає сервер боїв через мережу на `127.0.0.1:8787`.

Межі модулів, цикл симуляції, робота з даними та обмеження описані в [архітектурі](docs/architecture.md). Правила оригінальної гри та стан їх реалізації — у [docs/game-rules.md](docs/game-rules.md); повна карта документів — у [docs/README.md](docs/README.md).

## Коміти

Використовуємо Conventional Commits: `type(scope): description`. Scope необов'язковий. Приклади: `feat(sim): add priest rescue`, `fix(client): update bridge preview`, `perf(sim): index transports`.

`npm ci` або `npm install` встановлює Husky hook через `prepare`. Hook `commit-msg` перевіряє повідомлення локальним commitlint з `@commitlint/config-conventional`. Налаштування відповідає [офіційному посібнику commitlint](https://commitlint.js.org/guides/local-setup).

- `printf '%s\n' 'feat(sim): add priest rescue' | npm run lint:commit` перевіряє повідомлення вручну.
- `npm run lint:commits -- --last` перевіряє останній коміт.
- `npm run lint:commits -- --from <base-sha> --to HEAD` перевіряє нові коміти після вказаного SHA.

CI перевіряє коміти pull request відносно базової гілки й останній коміт push. Історію до цих змін не потрібно переписувати.

## Лінтинг і форматування

[Biome](https://biomejs.dev/) перевіряє й форматує все: JS/TS, Svelte, JSON, YAML, HTML і CSS. Налаштування — у `biome.json`. Стиль: два пробіли, одинарні лапки в JS/TS, крапки з комою, ширина рядка 100, оператори на початку перенесеного рядка.

- `npm run lint` перевіряє код; попередження теж завершують команду помилкою.
- `npm run lint:fix` застосовує безпечні автоматичні виправлення.
- `npm run format` форматує файли.
- `npm run format:check` перевіряє форматування без змін.

Hook `pre-commit` через lint-staged запускає `biome check --write` для підготовлених файлів. `npm run check` і CI перевіряють весь код. Експортовані ігрові дані, public-асети, збірки, lockfile та Markdown не форматуються. TypeScript окремо перевіряє типи через `npm run typecheck`.

Правила читабельності вимагають фігурних дужок у всіх умовах і циклах, окремого оголошення кожної змінної та `const` для незмінних значень. Вкладені тернарні вирази й присвоєння параметрам функцій заборонені. Максимальна вкладеність блоків становить 4 рівні, callback-функцій 3. Імпорти, які потрібні лише для типів, явно позначаються `type`.

Між методами класу, а також перед і після `if`, циклів, `switch`, `try`, функцій і класів потрібен порожній рядок. Такого правила в Biome немає, тому його надає власний плагін `scripts/blank-lines.js`; він лише повідомляє про порушення, а рядок треба додати вручну. JavaScript-плагіни в Biome поки мають статус Developer Preview і можуть ламатися навіть у patch-версіях, тому версію Biome у `package.json` зафіксовано точно.

Правило `noMagicNumbers` вимагає іменованих констант для чисел, крім кількох звичних (0, 1, 2, 10, 24, 60 тощо), значень властивостей об'єктів, індексів і операндів побітових операцій. Воно вимкнене для тестів, `scripts/`, алгоритмів `rng.ts` і `checksum.ts` та таблиці кадрів `texture-selection.ts`. Виняток для окремого місця записують коментарем `biome-ignore` з поясненням, для таблиці чисел — парою `biome-ignore-start` і `biome-ignore-end`.

Рекомендовані правила Biome, які суперечать наявному коду (наприклад, заборона `!` у TypeScript), вимкнено в `biome.json`. Ці правила не обмежують довжину функцій або кількість параметрів довільними лімітами, а продуктивність симуляції перевіряється окремо. Опис правил є в [довіднику Biome](https://biomejs.dev/linter/).
