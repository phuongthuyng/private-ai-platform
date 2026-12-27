#!/bin/sh
# Checks every configuration file with the program that reads it. Needs Docker.
set -eu
# Stops Git Bash on Windows from rewriting the paths inside the containers.
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
root=$(pwd -W 2>/dev/null || pwd)

image() { sed -n "s|^ *image: \($1:.*\)|\1|p" docker-compose.yml | head -1; }
run() { docker run --rm -v "$root/infra:/infra:ro" "$@"; }

for file in dev prod; do
  APP_VERSION=check ENV_FILE=.env.example docker compose --env-file .env.example \
    -f docker-compose.yml -f "docker-compose.$file.yml" config --quiet
  echo "OK    docker-compose.$file.yml"
done

run --entrypoint nginx -v "$root/infra/nginx/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
  "$(image nginx)" -t
run --entrypoint nginx -v "$root/infra/docker-logs/nginx.conf:/etc/nginx/nginx.conf:ro" \
  "$(image nginx)" -t
run --entrypoint promtool -v "$root/infra/prometheus:/etc/prometheus:ro" \
  "$(image prom/prometheus)" check config /etc/prometheus/prometheus.yml
run --entrypoint promtool -w /infra/prometheus "$(image prom/prometheus)" test rules alerts.test.yml
# start.sh ends by running alertmanager, here replaced by the checker.
run --entrypoint sh -v "$root/infra/alertmanager/alertmanager.yml:/etc/alertmanager/template.yml:ro" \
  -e ALERT_TOKEN=x -e ALERT_EMAIL=it@example.com -e SMTP_HOST=mail -e SMTP_PORT=25 \
  -e SMTP_FROM=it@example.com -e SMTP_USER=it -e SMTP_PASSWORD=x "$(image prom/alertmanager)" -c \
  'sed "s/^exec .*/exec amtool check-config \/tmp\/alertmanager.yml/; /--cluster/d" /infra/alertmanager/start.sh | sh'
run "$(image grafana/loki)" -config.file=/infra/loki/loki.yml -verify-config
run -e COMPOSE_PROJECT_NAME=check "$(image grafana/alloy)" validate /infra/alloy/config.alloy
echo "OK    all configuration files"
