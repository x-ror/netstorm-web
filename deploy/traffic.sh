#!/usr/bin/env bash
# Who came to netstorm.x-ror.win and what was played there. See docs/deploy.md.
#
#   deploy/traffic.sh user@server [days]
#
# Leaves two files in traffic-report/: site.html, the visits by Caddy's log (GoAccess), and
# battles.txt, the network game by the server's journal. Both have visitors' addresses in them.
# `SSH="ssh -i key"` picks the key you log in with.
set -euo pipefail
usage='usage: deploy/traffic.sh user@server [days]'
host=${1:?$usage}
days=${2:-30}
[[ $days =~ ^[1-9][0-9]*$ ]] || { echo "$usage" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
out=$here/../traffic-report
read -ra ssh_cmd <<<"${SSH:-ssh}"
remote() { "${ssh_cmd[@]}" "$host" "$@"; }

umask 077
mkdir -p "$out"
battles_tmp=$(mktemp "$out/.battles.XXXXXX")
site_tmp=$(mktemp "$out/.site.XXXXXX")
trap 'rm -f "$battles_tmp" "$site_tmp"' EXIT

remote "cd netstorm-site/battles && docker compose exec -T battles node --input-type=module - /data/stats.db $days" \
  <"$here/traffic-report.mjs" >"$battles_tmp"

remote bash -s -- "$days" <<'SERVER' >"$site_tmp"
set -euo pipefail
days=$1
geo=$HOME/netstorm-site/battles/app
image=allinurl/goaccess:1.9.4
countries=()
[ ! -e "$geo/country.mmdb" ] || countries=(--geoip-database=/geo/country.mmdb)
docker image inspect "$image" >/dev/null 2>&1 || docker pull --quiet "$image" >/dev/null
cd ~/tavernlab-site
# The log is read inside Caddy's container, the only one that may; the report is made in another,
# which has no network.
if ! docker compose exec -T site sh -c 'for f in /var/log/netstorm/access*; do
  [ -e "$f" ] && exit 0
done
exit 1' </dev/null; then
  echo 'no access log files yet in /var/log/netstorm' >&2
  exit 1
fi
docker compose exec -T site sh -c 'for f in /var/log/netstorm/access*; do
  [ -e "$f" ] || continue
  case $f in *.gz) zcat "$f" ;; *) cat "$f" ;; esac
done' </dev/null |
  docker run --rm -i --network none -v "$geo:/geo:ro" "$image" \
    -a -o html --log-format=CADDY --keep-last="$days" "${countries[@]}" -
SERVER

mv "$battles_tmp" "$out/battles.txt"
mv "$site_tmp" "$out/site.html"

cat "$out/battles.txt"
echo
echo "site: $(cd "$out" && pwd)/site.html"
