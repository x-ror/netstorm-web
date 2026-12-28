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
[[ $days =~ ^[0-9]+$ ]] || { echo "$usage" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
out=$here/../traffic-report
read -ra ssh_cmd <<<"${SSH:-ssh}"
remote() { "${ssh_cmd[@]}" "$host" "$@"; }

umask 077
mkdir -p "$out"

remote "cd netstorm-site/battles && docker compose exec -T battles node --input-type=module - /data/stats.db $days" \
  <"$here/traffic-report.mjs" >"$out/battles.txt"

remote bash -s -- "$days" <<'SERVER' >"$out/site.html"
set -euo pipefail
days=$1
geo=$HOME/netstorm-site/battles/app
countries=()
[ ! -e "$geo/country.mmdb" ] || countries=(--geoip-database=/geo/country.mmdb)
cd ~/tavernlab-site
# The log is read inside Caddy's container, the only one that may; the report is made in another,
# which has no network.
docker compose exec -T site sh -c 'for f in /var/log/netstorm/access*; do
  case $f in *.gz) zcat "$f" ;; *) cat "$f" ;; esac
done' </dev/null |
  docker run --rm -i --network none -v "$geo:/geo:ro" allinurl/goaccess:1.9.4 \
    -a -o html --log-format=CADDY --keep-last="$days" "${countries[@]}" -
SERVER

cat "$out/battles.txt"
echo
echo "site: $(cd "$out" && pwd)/site.html"
