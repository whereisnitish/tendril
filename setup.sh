#!/usr/bin/env bash
# Tendril setup for macOS / Linux (Windows: use setup.ps1).
#
#   bash setup.sh             create infrastructure/.env with fresh secrets, then build and start
#   bash setup.sh --no-start  only create infrastructure/.env
#
# An existing infrastructure/.env is never overwritten.
set -euo pipefail

cd "$(dirname "$0")/infrastructure"

start=1
[ "${1:-}" = "--no-start" ] && start=0

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is required: https://docs.docker.com/get-docker/" >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose v2 is required (the 'docker compose' command)." >&2
  exit 1
fi

# URL-safe base64 of N random bytes (Fernet keys keep their '=' padding).
rand_b64() { head -c "$1" /dev/urandom | base64 | tr -d '\n' | tr '+/' '-_'; }

if [ -f .env ]; then
  echo "infrastructure/.env already exists; keeping it."
else
  pg_password=$(rand_b64 24 | tr -d '=')
  jwt_secret=$(rand_b64 48 | tr -d '=')
  fernet_key=$(rand_b64 32)
  awk -v pg="$pg_password" -v jwt="$jwt_secret" -v key="$fernet_key" '
    /^POSTGRES_PASSWORD=/          { print "POSTGRES_PASSWORD=" pg; next }
    /^JWT_SECRET=/                 { print "JWT_SECRET=" jwt; next }
    /^CREDENTIAL_ENCRYPTION_KEYS=/ { print "CREDENTIAL_ENCRYPTION_KEYS=" key; next }
    { print }
  ' .env.example > .env
  chmod 600 .env
  echo "Created infrastructure/.env with generated secrets."
fi

if [ "$start" = 0 ]; then
  echo "Next: cd infrastructure && docker compose up -d --build"
  exit 0
fi

echo "Building and starting Tendril (the first build takes several minutes)..."
docker compose up -d --build

web_port=$(grep -E '^WEB_PORT=' .env | cut -d= -f2)
echo
echo "Tendril is starting. Open http://localhost:${web_port:-3000} and create an account."
echo "Status: cd infrastructure && docker compose ps"
