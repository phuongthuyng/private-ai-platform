#!/bin/sh
# Fails if any service that handles company data can reach the internet.
set -u
# Stops Git Bash on Windows from rewriting /dev/tcp into a Windows path.
export MSYS_NO_PATHCONV=1

running=$(docker compose ps --services --status running)
is_running() { echo "$running" | grep -qx "$1"; }

check() {
  service=$1
  shift
  if ! is_running "$service"; then
    echo "ERROR $service is not running"
    return 1
  elif docker compose exec -T "$service" "$@" >/dev/null 2>&1; then
    echo "FAIL  $service can reach the internet"
    return 1
  fi
  echo "OK    $service is isolated"
}

# 1.1.1.1 is an IP on purpose: a DNS failure alone must not count as isolation.
python="import socket; socket.create_connection(('1.1.1.1', 443), 5)"
bash='exec 3<>/dev/tcp/1.1.1.1/443'
check backend python -c "$python" & pids=$!
check worker python -c "$python" & pids="$pids $!"
check postgres timeout 5 bash -c "$bash" & pids="$pids $!"
check ollama timeout 5 bash -c "$bash" & pids="$pids $!"

# Monitoring is optional. Loki has no shell to try from; it is on the same network only.
if is_running alloy; then
  check alloy timeout 5 bash -c "$bash" & pids="$pids $!"
fi
for service in prometheus grafana; do
  if is_running "$service"; then
    check "$service" wget -T 5 -q -O /dev/null http://1.1.1.1 & pids="$pids $!"
  fi
done

failed=0
for pid in $pids; do
  wait "$pid" || failed=1
done
exit $failed
