# Деплой на власний сервер

Після кожного push у `main` GitHub Actions збирає клієнт і публікує його на <https://netstorm.x-ror.win> через [deploy.yml](../.github/workflows/deploy.yml). [Сервер боїв](#сервер-боїв) оновлюється окремо.

## Як це влаштовано

На сервері вже живуть інші проєкти, а порти 80 і 443 тримає Caddy з `~/tavernlab-site`. Свого вебсервера в нас немає: той самий Caddy віддає і наші файли. Тут же налаштовано й адресу особистої сторінки автора, <https://x-ror.win>: її вміст і деплой живуть у репозиторії `x-ror.github.io`, а тут лише адреса, бо файл Caddy один на всіх. `www.x-ror.win` перенаправляє на неї.

| На сервері | Що це | Хто пише |
| --- | --- | --- |
| `~/netstorm-site/www` | збірка клієнта, `version.txt` — SHA коміту | GitHub Actions, через `rsync` |
| `~/x-ror-site/www` | особиста сторінка | GitHub Actions репозиторію `x-ror.github.io` |
| `~/netstorm-site/battles` | сервер боїв через мережу: `compose.yml` ([deploy/battles](../deploy/battles/compose.yml)), `app/battles.mjs` — збірка, `run/` — сокет для Caddy, `data/` — акаунти гравців (`accounts.db`) і їхні копії та журнал (`stats.db`), `before/` — попередня версія | `deploy/setup.sh battles` |
| `~/netstorm-site/edge/Caddyfile` | [deploy/Caddyfile](../deploy/Caddyfile): бере Caddyfile tavernlab і додає наші адреси | `deploy/setup.sh edge` |
| `~/tavernlab-site/compose.override.yml` | [deploy/compose.override.yml](../deploy/compose.override.yml): монтує ці теки в контейнер Caddy | `deploy/setup.sh edge` |

Деплой tavernlab переписує `compose.yml` і `.env`, а `compose.override.yml` не чіпає, тож наша адреса його переживає. Звідси й обмеження:

- поки існує `compose.override.yml`, теки `~/netstorm-site/edge` і `~/netstorm-site/battles/run` видаляти не можна: без них Caddy не запуститься, і сайт tavernlab теж;
- якщо зупинити контейнер tavernlab, не працюватиме й наш сайт;
- коли деплой tavernlab чи `setup.sh edge` перезапускає Caddy, бої через мережу стають на кілька секунд, доки гравці з'єднаються знову самі.

Ключ GitHub Actions лежить у середовищі `hetzner`, доступному лише з `main`. На сервері він обмежений командою `rrsync -wo`: може тільки писати в `~/netstorm-site/www`, без shell, Docker і решти проєктів.

## Сервер боїв

`wss://netstorm.x-ror.win/net` — окремий контейнер (`netstorm-battles`), що лише роздає гравцям команди одне одного; як він працює, описано в [architecture.md](architecture.md), розділ «Бій через мережу». Мережі контейнер не має зовсім: Caddy заходить у нього через Unix-сокет у `~/netstorm-site/battles/run`. Тож ні порту назовні, ні дороги до інших контейнерів чи інтернету з нього немає. Пам'яті йому дано до 256 МБ, процесора — пів ядра. Якщо сервер лежить, `/net` відповідає 502, а сайт працює далі.

Цей самий контейнер зберігає акаунти гравців, у `data/accounts.db` (SQLite). Це єдине на сервері, чого не відновити з репозиторію, тож теку `data/` не видаляйте. Оновлення її не чіпає. Копії за останні сім днів лежать у `data/copies`, на тому самому диску. Щоб повернутися до копії: `docker compose stop`, замінити `accounts.db` копією, видалити `accounts.db-wal` і `accounts.db-shm`, якщо вони є, і `docker compose start`.

Оновлює його людина, бо ключ GitHub Actions туди не дістає:

```sh
deploy/setup.sh battles user@server   # збирає сервер із робочої копії, замінює й перезапускає
```

Новий сервер, що не запустився, скрипт замінює попереднім. Бої, що саме тривають, оновлення обриває.

Коли оновлювати, каже workflow Deploy: він порівнює збірку на сервері зі своєю (`https://netstorm.x-ror.win/net` відповідає `protocol N, build …`). Інша збірка — попередження: нове на сайті може її потребувати, тож зміну в `packages/net` чи `packages/server` теж краще викладати до злиття. Інший протокол — помилка, бо мережева гра на сайті тоді не працює; щоб до цього не дійшло, зміну `PROTOCOL_VERSION` викладайте на сервер перед злиттям у `main`. Правил гри сервер не знає: версію правил він звіряє лише між гравцями однієї кімнати, тож зміна `RULES_VERSION` оновлення не потребує.

Подивитися на нього: `cd ~/netstorm-site/battles && docker compose logs --tail 50`. Прибрати: `docker compose down` там само; пункт «Гра через мережу» зникне, коли зі збірки прибрати `VITE_NET_SERVER`.

## Хто заходить

Записують двоє, і обидва зберігають повні IP-адреси приблизно 30 днів. Про це сказано гравцям у головному меню.

| Що | Де | Що в записах |
| --- | --- | --- |
| Лог Caddy, лише для `netstorm.x-ror.win` | Docker-том `netstorm_logs` | кожен запит: час, IP, шлях, відповідь, браузер, мова, звідки прийшли |
| Журнал сервера боїв ([journal.ts](../packages/server/src/journal.ts)) | `~/netstorm-site/battles/data/stats.db` | підключення й відключення, кімнати, старт бою з налаштуваннями, стихіями й рангами сторін і його кінець, імʼя, стихія й ранг гравця на вході, відмови, десинхронізації, дії з акаунтами |
| Те, що гра сама каже серверу ([report.ts](../packages/net/src/report.ts)), у тому самому журналі | там само | відкриття сторінки (телефон, планшет чи компʼютер, дотик, мова браузера), початок бою (місія, сутичка, мережа, перегляд), його кінець (виграно, програно, покинуто, скільки тривав), помилки гри; без IP, лише країна |

Підключення — це кожне відкриття сторінки «Гра через мережу», а не лише вхід у бій: список відкритих боїв іде тією самою лінією.

У журналі через 30 днів стираються IP, номер сесії й імʼя, лишаються країна й сама подія; через рік зникає і вона. Дії з акаунтами й те, що каже про себе гра, з адресою не повʼязуються ніколи (хоча сам запит видно в лозі Caddy, поки той живе), а кодів акаунтів і ключів повернення в бій там немає. Копій `stats.db` не роблять. Caddy 2.10 змінює файли лише за розміром, тому лог ріжеться по 1 МБ, а старі файли видаляються через 30 днів після закриття: адреса живе 30 днів і ще стільки, скільки наповнювався її файл.

Якщо хтось просить стерти свої дані раніше, сервер зупиняти не треба. `secure_delete` діє лише на те зʼєднання, яке його ввімкнуло, а без `wal_checkpoint` стерте лишається у файлі `stats.db-wal`, тож усі три команди йдуть одним зʼєднанням:

```sh
cd ~/netstorm-site/battles
sql="PRAGMA secure_delete = ON; UPDATE event SET ip = NULL, session = NULL, name = NULL WHERE ip = '203.0.113.7'; PRAGMA wal_checkpoint(TRUNCATE)"
docker compose exec -T -e SQL="$sql" battles node -e "new (require('node:sqlite').DatabaseSync)('/data/stats.db').exec(process.env.SQL)"
```

У лозі Caddy рядків окремої адреси не стерти: або чекати 30 днів, або видалити файли логу в томі `netstorm_logs`.

Країну визначає [DB-IP Lite](https://db-ip.com) (CC BY 4.0, IP Geolocation by DB-IP): `setup.sh battles` завантажує свіжу базу й кладе в `battles/app/country.mmdb`.

Звіт:

```sh
deploy/traffic.sh user@server        # за 30 днів; інший строк — другим аргументом
```

Кладе у `traffic-report/` (поза git) `site.html` — відвідини за логом Caddy, звіт [GoAccess](https://goaccess.io) — і `battles.txt` — гру через мережу за журналом. Назовні на сервері нічого не відкрито.

Щоб почати записувати після змін у цьому розділі, потрібні обидва кроки: `setup.sh battles` (він обриває бої, що тривають) і `setup.sh edge`.

## Викладка

- Файли порівнюються за вмістом, тому незмінені звуки й музика зберігають ETag і не завантажуються у гравців знову.
- `assets/` попередніх збірок лишаються: вкладка, відкрита до деплою, бере скрипт ШІ аж на старті матчу. Це близько 1 МБ на деплой. Прибрати старі: Actions → Deploy → Run workflow з `prune`.
- Крок «Check the site» порівнює `version.txt` на сайті з комітом. Якщо DNS не веде на сервер, крок лише попереджає.

Відкотити: revert у `main`, або Re-run потрібного старого запуску Deploy.

## Налаштування з нуля

Потрібні `gh` із правами на репозиторій і вхід на сервер по ssh. Ключ для входу задає `SSH`:

```sh
export SSH="ssh -i ~/.ssh/<ключ> -o IdentitiesOnly=yes"
deploy/setup.sh key user@server    # ключ для Actions; повторний запуск замінює його новим
deploy/setup.sh battles user@server # сервер боїв; до edge, бо Caddy монтує його теку
deploy/setup.sh edge user@server   # адреси в Caddy; повторити після зміни deploy/Caddyfile чи override
```

`edge` спершу перевіряє конфіг в окремому контейнері, потім перезапускає Caddy (кілька секунд простою всіх сайтів) і повертає все назад, якщо сайт tavernlab не відповів.

Ключ для іншого репозиторію створюють, запустивши `setup.sh key user@server <тека>` у його клоні: ключ відкриє лише `~/<тека>/www`.

DNS: записи `A` для `netstorm.x-ror.win`, `x-ror.win` і `www.x-ror.win` на адресу сервера. Сертифікат Caddy отримує сам; після зміни DNS це може тривати, бо невдалі спроби він повторює дедалі рідше. Щоб не чекати, запустіть `deploy/setup.sh edge` ще раз.

Прибрати наш сайт із сервера: видалити `~/tavernlab-site/compose.override.yml`, виконати там `docker compose up -d` (зникне й `x-ror.win`), видалити том логів (`docker volume rm tavernlab-site_netstorm_logs`), зупинити сервер боїв (`docker compose down` у `~/netstorm-site/battles`), забрати `battles/data`, якщо акаунти ще потрібні, і лише потім видаляти `~/netstorm-site` та рядок `netstorm-web-github-actions` у `~/.ssh/authorized_keys`.
