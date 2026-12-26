#!/bin/sh
# Fails if any service that handles company data can reach the internet.
set -u
# Stops Git Bash on Windows from rewriting /dev/tcp into a Windows path.
export MSYS_NO_PATHCONV=1

check() {
  service=$1
  shift
  if ! docker compose exec -T "$service" true; then
    echo "ERROR $service is not running"
    return 1
  elif docker compose exec -T "$service" "$@" >/dev/null 2>&1; then
    echo "FAIL  $service can reach the internet"
    return 1
  fi
  echo "OK    $service is isolated"
}

# 1.1.1.1 is an IP on purpose: a DNS failure alone must not count as isolation.
check backend python -c "import socket; socket.create_connection(('1.1.1.1', 443), 5)" & backend=$!
check worker python -c "import socket; socket.create_connection(('1.1.1.1', 443), 5)" & worker=$!
check postgres timeout 5 bash -c 'exec 3<>/dev/tcp/1.1.1.1/443' & postgres=$!
check ollama timeout 5 bash -c 'exec 3<>/dev/tcp/1.1.1.1/443' & ollama=$!

failed=0
for pid in $backend $worker $postgres $ollama; do
  wait "$pid" || failed=1
done
exit $failed
