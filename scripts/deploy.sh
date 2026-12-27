#!/bin/sh
# Installs a version that CI has built, and goes back to the previous one when it does not start.
#   sh scripts/deploy.sh <commit>
set -eu
cd "$(dirname "$0")/.."
version=${1:?Usage: sh scripts/deploy.sh <commit>}
state=.deployed-version
previous=$(cat "$state" 2>/dev/null || true)

compose() {
  APP_VERSION=$1
  export APP_VERSION
  shift
  docker compose -f docker-compose.yml -f docker-compose.prod.yml "$@"
}

healthy() {
  for _ in $(seq 30); do
    if compose "$1" exec -T nginx wget -qO- http://127.0.0.1/health 2>/dev/null \
      | grep -q '"status":"ok"'; then
      return 0
    fi
    sleep 3
  done
  return 1
}

compose "$version" pull nginx backend worker

# Migrations only go forward, so the data is copied before they run.
if [ -n "$(compose "$version" ps -q postgres)" ]; then
  umask 077
  mkdir -p backups
  file=backups/before-$version.dump
  # The variables are those of the container.
  # shellcheck disable=SC2016
  compose "$version" exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$file"
  [ -s "$file" ]
  echo "Database saved to $file"
fi

if compose "$version" up -d --no-build && healthy "$version"; then
  echo "$version" > "$state"
  echo "Running $version"
  exit 0
fi

echo "$version is not healthy" >&2
compose "$version" logs --tail 40 backend >&2
if [ -n "$previous" ]; then
  echo "Going back to $previous" >&2
  compose "$previous" up -d --no-build && healthy "$previous" && echo "Running $previous" >&2
fi
exit 1
