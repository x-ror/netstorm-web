#!/usr/bin/env bash
# Connects a server to .github/workflows/deploy.yml. See docs/deploy.md.
#
#   deploy/setup.sh key user@server [folder]
#                                      a new SSH key for the workflow, which can only write
#                                      to ~/netstorm-site/www; replaces the earlier one. Run in
#                                      another repository with another folder, for its site
#   deploy/setup.sh battles user@server
#                                      the server of battles, built here from the working copy;
#                                      again whenever the Deploy workflow says it is out of date.
#                                      Battles being fought are cut short; the accounts in
#                                      battles/data stay
#   deploy/setup.sh edge user@server   the site's address in the Caddy of tavernlab; again
#                                      after a change of deploy/Caddyfile or the override
#
# `SSH="ssh -i key"` picks the key you log in with.
set -euo pipefail
usage='usage: deploy/setup.sh key|battles|edge user@server [folder]'
step=${1:?$usage}
host=${2:?$usage}
folder=${3:-netstorm-site}
here=$(cd "$(dirname "$0")" && pwd)
read -ra ssh_cmd <<<"${SSH:-ssh}"
remote() { "${ssh_cmd[@]}" "$host" "$@"; }

setup_key() {
  local name environment=hetzner address=${host#*@} known repo branch
  read -r repo branch < <(gh repo view --json nameWithOwner,defaultBranchRef \
    --jq '.nameWithOwner + " " + .defaultBranchRef.name')
  name=${repo#*/}-github-actions
  known=$(ssh-keygen -F "$address" | grep -v '^#' | awk -v h="$address" '{print h, $2, $3}')
  [ -n "$known" ] || { echo "log in to $address over ssh once: its key is not in known_hosts" >&2; exit 1; }
  remote "command -v rrsync >/dev/null && mkdir -p $folder/www"

  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  ssh-keygen -q -t ed25519 -N '' -C "$name" -f "$tmp/key"
  # Only the line of this name is replaced; the other keys stay as they are.
  { printf 'restrict,command="rrsync -wo -munge %s/www" ' "$folder"; cat "$tmp/key.pub"; } |
    remote "set -e; umask 077; f=.ssh/authorized_keys; cp \$f \$f.before
      { grep -v ' $name\$' \$f || true; cat; } > \$f.new; mv \$f.new \$f"

  # The key is in an environment that only the main branch can use.
  gh api -X PUT "repos/$repo/environments/$environment" --silent --input - <<<'{
    "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
  }'
  gh api "repos/$repo/environments/$environment/deployment-branch-policies" \
    --jq '.branch_policies[].name' | grep -qx "$branch" ||
    gh api -X POST "repos/$repo/environments/$environment/deployment-branch-policies" \
      --silent -f name="$branch"
  gh secret set DEPLOY_SSH_KEY --env $environment <"$tmp/key"
  gh variable set DEPLOY_KNOWN_HOSTS --env $environment --body "$known"
  gh variable set DEPLOY_HOST --env $environment --body "$host"
  echo "done: the next push to $branch of $repo uploads to $host"
}

# The countries by address, DB-IP Lite (CC BY 4.0, https://db-ip.com), new every month. Without it
# the server runs as well and only knows no countries.
send_countries() {
  local month prev file
  file=$(mktemp)
  month=$(date -u +%Y-%m)
  prev=$(date -u -d "$month-01 -1 day" +%Y-%m 2>/dev/null || date -u -v1d -v-1d +%Y-%m)
  for month in "$month" "$prev"; do
    if curl -sfL "https://download.db-ip.com/free/dbip-country-lite-$month.mmdb.gz" | gunzip >"$file"; then
      if remote 'mkdir -p netstorm-site/battles/app && cat > netstorm-site/battles/app/country.new && mv netstorm-site/battles/app/country.new netstorm-site/battles/app/country.mmdb' <"$file"; then
        rm -f "$file"
        return
      fi
      rm -f "$file"
      return 1
    fi
  done
  rm -f "$file"
  echo 'no database of countries to be had: the server keeps the one it has' >&2
}

setup_battles() {
  (cd "$here/.." && npm run --silent build:server)
  send_countries
  remote 'cd netstorm-site && mkdir -p battles/new battles/app battles/run && mkdir -p -m 700 battles/data && cat > battles/new/battles.mjs' \
    <"$here/../packages/server/dist/battles.mjs"
  remote 'cat > netstorm-site/battles/new/compose.yml' <"$here/battles/compose.yml"
  remote bash -s <<'SERVER'
set -euo pipefail
cd ~/netstorm-site/battles
docker compose -f new/compose.yml pull --quiet </dev/null
rm -rf before && mkdir before
[ ! -e compose.yml ] || cp compose.yml app/battles.mjs before/
mv new/compose.yml compose.yml
mv new/battles.mjs app/battles.mjs
rmdir new
start() { docker compose up -d --force-recreate --wait --wait-timeout 60 </dev/null; }

if start; then
  docker compose logs --no-log-prefix --tail 1 battles
  exit
fi

docker compose logs --tail 20 battles >&2
if [ -e before/compose.yml ]; then
  echo 'the new server does not start: putting the old one back' >&2
  cp before/compose.yml . && cp before/battles.mjs app/
  start
else
  echo 'the server does not start' >&2
  docker compose down </dev/null
fi
exit 1
SERVER
}

setup_edge() {
  remote 'mkdir -p netstorm-site/edge netstorm-site/www netstorm-site/battles/run x-ror-site/www && cat > netstorm-site/edge/Caddyfile.new' \
    <"$here/Caddyfile"
  remote 'cat > netstorm-site/edge/compose.override.yml' <"$here/compose.override.yml"
  remote bash -s <<'SERVER'
set -euo pipefail
edge=$HOME/netstorm-site/edge
cd ~/tavernlab-site
override=compose.override.yml
if [ -e $override ] && ! grep -q netstorm-web $override; then
  echo "~/tavernlab-site/$override is there and is not ours: join the two by hand" >&2
  exit 1
fi

# In a container of its own first: a mistake here would stop the other site too.
image=$(docker compose ps site --format '{{.Image}}')
address=$(sed -n 's/^SITE_ADDRESS=//p' .env)
mkdir -p "$edge/check"
cp "$edge/Caddyfile.new" "$edge/check/Caddyfile"
docker run --rm --network none -e "SITE_ADDRESS=$address" \
  -v "$edge/check:/etc/caddy-netstorm:ro" "$image" \
  caddy validate --config /etc/caddy-netstorm/Caddyfile --adapter caddyfile </dev/null

rm -rf "$edge/before" && mkdir "$edge/before"
[ ! -e $override ] || cp $override "$edge/before/"
[ ! -e "$edge/Caddyfile" ] || cp "$edge/Caddyfile" "$edge/before/"
mv "$edge/Caddyfile.new" "$edge/Caddyfile"
mv "$edge/compose.override.yml" $override
rm -r "$edge/check"

case $address in
  '' | :*) url=http://localhost ;;
  *) url=https://$address ;;
esac
restart() { docker compose up -d --no-deps --force-recreate site </dev/null; }
answers() { curl -sf -o /dev/null --max-time 5 --retry 10 --retry-delay 2 --retry-all-errors "$url/"; }

if restart && answers; then
  echo "ok: $url answers as before"
  exit
fi

echo "$url does not answer: putting everything back" >&2
docker compose logs --tail 20 site >&2
rm $override
[ ! -e "$edge/before/$override" ] || cp "$edge/before/$override" .
[ ! -e "$edge/before/Caddyfile" ] || cp "$edge/before/Caddyfile" "$edge/"
restart
exit 1
SERVER
}

case $step in
  key) setup_key ;;
  battles) setup_battles ;;
  edge) setup_edge ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
