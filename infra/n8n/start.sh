#!/bin/sh
# Loads the workflows of the repository into n8n, then starts it.
set -eu
umask 077
state=/home/node/.n8n/.loaded

# n8n creates its database and the key for stored passwords only when it really starts.
if [ ! -f "$state" ]; then
  n8n start &
  until wget -qO /dev/null http://127.0.0.1:5678/healthz/readiness 2>/dev/null; do sleep 1; done
  kill $!
  wait $! || true
fi

# Each command below takes seconds, so nothing is loaded again until something changes.
now=$({ cat /start.sh /workflows/*.json; env | grep -E '^(SMTP_|AUTOMATION_|WEBHOOK_)' | sort; } | sha256sum)
if [ "$(cat "$state" 2>/dev/null)" != "$now" ]; then
  work=$(mktemp -d)
  node -e '
  const e = process.env;
  const header = (id, name, header, value) =>
    ({ id, name, type: "httpHeaderAuth", data: { name: header, value } });
  console.log(JSON.stringify([
    header("api", "Private AI, chỉ đọc", "Authorization", `Bearer ${e.AUTOMATION_TOKEN}`),
    header("webhook", "Private AI gửi sự kiện", "X-Webhook-Token", e.WEBHOOK_TOKEN),
    { id: "smtp", name: "Máy chủ gửi thư", type: "smtp", data: {
      host: e.SMTP_HOST, port: Number(e.SMTP_PORT), user: e.SMTP_USER || "",
      password: e.SMTP_PASSWORD || "", secure: e.SMTP_PORT === "465",
      disableStartTls: e.SMTP_TLS === "false",
    } },
  ]));' > "$work/credentials.json"
  n8n import:credentials --input="$work/credentials.json"
  mkdir "$work/workflows"
  for file in /workflows/*.json; do
    sed "s|SMTP_FROM|$SMTP_FROM|" "$file" > "$work/workflows/$(basename "$file")"
  done
  n8n import:workflow --separate --input="$work/workflows"
  for file in /workflows/*.json; do
    n8n publish:workflow --id="$(node -p "require('$file').id")"
  done
  rm -rf "$work"
  echo "$now" > "$state"
fi

# Not needed any more, and workflows should not be able to find them.
unset AUTOMATION_TOKEN WEBHOOK_TOKEN SMTP_USER SMTP_PASSWORD
exec n8n start
