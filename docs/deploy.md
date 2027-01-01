# Deployment and operations

[NetStorm Web](https://netstorm.x-ror.win/) has two release paths. Every push to `main` publishes the browser client. An operator updates the battle server separately. **Replacing the battle server ends active games.** Plan that step before merging a protocol change.

## Check a release

Run these checks from any machine with HTTPS access.

```sh
curl -fsS https://netstorm.x-ror.win/version.txt
curl -fsS https://netstorm.x-ror.win/net
```

The first response should match the deployed commit SHA. The second reports `protocol N, build HASH`. The [Deploy workflow](../.github/workflows/deploy.yml) checks both after upload.

| Result | What to do |
| --- | --- |
| Unexpected client SHA | Check the upload and the domain’s A record. The workflow skips the SHA check with a warning if DNS points elsewhere. |
| Same protocol, different server build | Review changes to `packages/server` and `packages/net`. Deploy the matching server if the client relies on new behavior. |
| Different protocol | Network play is incompatible. Deploy the matching server before publishing a client that changes `PROTOCOL_VERSION`. |
| `/net` returns 502 while the game loads | Check the battle container and its Unix socket. The static client can still serve single-player games. |

A change to `RULES_VERSION` alone does not require a server release. The server checks that clients in a room agree on the rules. See [Network play](architecture.md#network-play).

## Client releases

The workflow builds the client with `VITE_NET_SERVER=wss://netstorm.x-ror.win/net` and uploads `packages/client/dist/` to `~/netstorm-site/www`. The `hetzner` environment supplies `DEPLOY_SSH_KEY`, `DEPLOY_HOST` and `DEPLOY_KNOWN_HOSTS`. The key is restricted to write-only rsync access under the web root. It cannot restart containers or access account data.

Assets go up before the HTML that points to them. Content comparisons preserve the ETags of unchanged files. Older hashed assets stay available because a tab opened before a release may load its AI worker much later. To reclaim space, run **Actions → Deploy → Run workflow** with `prune` enabled. Older tabs may then need a reload.

To roll back the client, revert the change on `main` or rerun a known-good Deploy job. Check server compatibility before choosing an older build.

## Battle server releases

The [setup script](../deploy/setup.sh) builds from **your local working tree**. Check the branch, commit and working tree before running it. Replace `user@server` with the deployment account.

```sh
git status --short --branch
git rev-parse HEAD
deploy/setup.sh battles user@server
```

The script stages the bundle and [Compose file](../deploy/battles/compose.yml), saves the previous pair in `before/` and restarts the service. If startup fails, it attempts to restore that pair. Persistent data stays in `data/`. Check both public endpoints again.

Inspect the container on the server.

```sh
cd ~/netstorm-site/battles
docker compose ps
docker compose logs --tail 50 battles
```

The container has no external network interface. Caddy reaches it through `run/battles.sock`. Compose limits it to 256 MB of memory and half a CPU. The internal health check uses `/health` on the socket.

## Account recovery

**Preserve `~/netstorm-site/battles/data/` before replacing or retiring the host.** The repository cannot restore player accounts. The server keeps a week of SQLite copies under `data/copies/` on the same disk. A disk failure can take those copies with it.

To restore an account backup, schedule an interruption and work in `~/netstorm-site/battles`.

1. Stop the service with `docker compose stop`. Save the current `accounts.db` and any matching `-wal` and `-shm` files together in a separate recovery directory.
2. Put the selected backup in `data/accounts.db`. Check ownership and write access for the container user. Move aside any stale `accounts.db-wal` and `accounts.db-shm` files before starting the restored database.
3. Run `docker compose start`. Check the container logs, `/net` and a known account before discarding the recovery copy.

`stats.db` holds the event journal and has no scheduled backup. Leave it alone during account recovery.

## Traffic and privacy

The [player policy](https://netstorm.x-ror.win/en/policy/) describes the records players can expect. Keep both [policy translations](../packages/client/policy/) in sync with operational changes.

| Record | Location and retention |
| --- | --- |
| HTTP requests | Caddy writes IP, path, response, browser, language and referrer to the `netstorm_logs` volume. Files rotate at 1 MiB. A closed file can remain for another 30 days, so an entry may be older than 30 days. |
| Connections, rooms and matches | The [journal](../packages/server/src/journal.ts) stores events in `data/stats.db`. IP address, name and session identifier expire after 30 days. Event and country expire after a year. Opening the lobby counts as a connection. |
| Client reports and account events | [Reports](../packages/net/src/report.ts) cover visits, device category, language, match outcomes and errors. The journal omits IP addresses for these and for account actions. Caddy still sees the HTTP requests. Account codes and reconnect keys stay out of the journal. |

Run `deploy/traffic.sh user@server` locally for the last 30 days, or pass a day count as the second argument. The script writes a GoAccess report to `traffic-report/site.html` and a game summary to `traffic-report/battles.txt`. Keep this untracked directory private. Country lookup uses [IP Geolocation by DB-IP](https://db-ip.com/) (DB-IP Lite, CC BY 4.0), refreshed by the battle deployment.

### Remove journal identifiers early

For a verified request, substitute the exact address for the example below. This clears identifiers in the battle journal. It does not remove an account or edit the separate Caddy logs. Use one SQLite connection so secure deletion applies to the update and the checkpoint follows it.

```sh
cd ~/netstorm-site/battles
sql="PRAGMA secure_delete = ON; UPDATE event SET ip = NULL, session = NULL, name = NULL WHERE ip = '203.0.113.7'; PRAGMA wal_checkpoint(TRUNCATE)"
docker compose exec -T -e SQL="$sql" battles node -e "new (require('node:sqlite').DatabaseSync)('/data/stats.db').exec(process.env.SQL)"
```

Caddy rotates whole files. Removing a log file also removes unrelated records. Account for that separately when handling a request.

## Shared host and first installation

The existing `~/tavernlab-site` stack owns ports 80 and 443. Our [Compose override](../deploy/compose.override.yml) mounts the [Caddy configuration](../deploy/Caddyfile), site roots, log volume and battle socket into that stack. The personal site at `x-ror.win` has its own repository and web root, `~/x-ror-site/www`.

**Keep `~/netstorm-site/edge` and `~/netstorm-site/battles/run` in place while the override is active.** Removing either can prevent Caddy from starting for all sites. Stopping the shared proxy affects all sites and briefly disconnects players.

Use an account with SSH access to the host and `gh` access to the repository. Verify the server’s SSH host key before setup. The host needs Docker Compose and `rrsync`. Point the A records for `netstorm.x-ror.win`, `x-ror.win` and `www.x-ror.win` at the host. Caddy handles certificates.

```sh
export SSH="ssh -i ~/.ssh/deployment_key -o IdentitiesOnly=yes"
deploy/setup.sh key user@server
deploy/setup.sh battles user@server
deploy/setup.sh edge user@server
```

- `key` rotates the workflow key. Run it again only when rotation is intended.
- `battles` prepares the service and socket before Caddy mounts the directory.
- `edge` validates the configuration in a separate container, restarts the proxy and checks the existing site. It attempts a rollback on failure. Repeat this step after changing the Caddyfile or override.

After setup, run Deploy from `main` and verify both endpoints. For retirement, back up the accounts first. Coordinate removal of the shared override with the other sites, recreate the proxy without the mounts, stop the battle stack, then retire the deployment key and unused directories. Removing the override also disconnects `x-ror.win` unless it has been migrated.
