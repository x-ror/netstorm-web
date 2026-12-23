# Деплой на власний сервер

Кожен push у `main` збирає клієнт і викладає його на <https://netstorm.x-ror.win> (workflow [deploy.yml](../.github/workflows/deploy.yml)). GitHub Pages (`pages.yml`) працює незалежно від цього.

## Як це влаштовано

На сервері вже живуть інші проєкти, а порти 80 і 443 тримає Caddy з `~/tavernlab-site`. Свого вебсервера в нас немає: той самий Caddy віддає і наші файли.

| На сервері | Що це | Хто пише |
| --- | --- | --- |
| `~/netstorm-site/www` | збірка клієнта, `version.txt` — SHA коміту | GitHub Actions, через `rsync` |
| `~/netstorm-site/edge/Caddyfile` | [deploy/Caddyfile](../deploy/Caddyfile): бере Caddyfile tavernlab і додає нашу адресу | `deploy/setup.sh edge` |
| `~/tavernlab-site/compose.override.yml` | [deploy/compose.override.yml](../deploy/compose.override.yml): монтує обидві теки в контейнер Caddy | `deploy/setup.sh edge` |

Деплой tavernlab переписує `compose.yml` і `.env`, а `compose.override.yml` не чіпає, тож наша адреса його переживає. Звідси й обмеження:

- поки існує `compose.override.yml`, теку `~/netstorm-site/edge` видаляти не можна: без неї Caddy не запуститься, і сайт tavernlab теж;
- якщо зупинити контейнер tavernlab, не працюватиме й наш сайт.

Ключ GitHub Actions лежить у середовищі `hetzner`, доступному лише з `main`. На сервері він обмежений командою `rrsync -wo`: може тільки писати в `~/netstorm-site/www`, без shell, Docker і решти проєктів.

## Викладка

- Файли порівнюються за вмістом, тому незмінені звуки й музика зберігають ETag і не завантажуються у гравців знову.
- `assets/` попередніх збірок лишаються: вкладка, відкрита до деплою, бере скрипт ШІ аж на старті матчу. Це близько 1 МБ на деплой. Прибрати старі: Actions → Deploy → Run workflow з `prune`.
- Останній крок порівнює `version.txt` на сайті з комітом. Якщо DNS не веде на сервер, крок лише попереджає.

Відкотити: revert у `main`, або Re-run потрібного старого запуску Deploy.

## Налаштування з нуля

Потрібні `gh` із правами на репозиторій і вхід на сервер по ssh. Ключ для входу задає `SSH`:

```sh
export SSH="ssh -i ~/.ssh/<ключ> -o IdentitiesOnly=yes"
deploy/setup.sh key user@server    # ключ для Actions; повторний запуск замінює його новим
deploy/setup.sh edge user@server   # адреса в Caddy; повторити після зміни deploy/Caddyfile чи override
```

`edge` спершу перевіряє конфіг в окремому контейнері, потім перезапускає Caddy (кілька секунд простою обох сайтів) і повертає все назад, якщо сайт tavernlab не відповів.

DNS: запис `A` для `netstorm.x-ror.win` на адресу сервера. Сертифікат Caddy отримує сам; після зміни DNS це може тривати, бо невдалі спроби він повторює дедалі рідше. Щоб не чекати, запустіть `deploy/setup.sh edge` ще раз.

Прибрати наш сайт із сервера: видалити `~/tavernlab-site/compose.override.yml`, виконати там `docker compose up -d`, і лише потім видаляти `~/netstorm-site` та рядок `netstorm-web-github-actions` у `~/.ssh/authorized_keys`.
