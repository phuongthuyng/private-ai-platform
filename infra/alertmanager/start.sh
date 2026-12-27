#!/bin/sh
# Alertmanager does not read the environment, so its configuration is written here.
set -eu
umask 077
printf %s "$ALERT_TOKEN" > /tmp/alert_token
printf %s "${SMTP_PASSWORD:-}" > /tmp/smtp_password
sed -e "s|SMTP_HOST|$SMTP_HOST|" -e "s|SMTP_PORT|$SMTP_PORT|" -e "s|SMTP_FROM|$SMTP_FROM|" \
    -e "s|SMTP_TLS|${SMTP_TLS:-true}|" -e "s|ALERT_EMAIL|$ALERT_EMAIL|" \
    /etc/alertmanager/template.yml > /tmp/alertmanager.yml
if [ -n "${SMTP_USER:-}" ]; then
  sed -i "s|SMTP_USER|$SMTP_USER|" /tmp/alertmanager.yml
else
  sed -i '/smtp_auth/d' /tmp/alertmanager.yml
fi
exec alertmanager --config.file=/tmp/alertmanager.yml --storage.path=/alertmanager \
  --cluster.listen-address=
