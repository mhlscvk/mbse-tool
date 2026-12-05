#!/bin/bash
# Production deploy/rollback for /opt/systemodel. Run only through
# /usr/local/sbin/systemodel-deploy (scripts/ci/systemodel-deploy), which validates
# the arguments, holds the deploy lock and runs a temporary copy of this file
# taken from origin/master.
#
#   server-deploy.sh deploy   <sha>   move production to <sha>
#   server-deploy.sh rollback <sha>   same mechanics, to an earlier master commit
#
# Only what changed between the running commit and <sha> is rebuilt/reloaded.
# If any step or the health check fails, production is moved back to the
# commit it was running, rebuilt and health-checked again; the run still
# exits non-zero so the GitHub job is red.
#
# Exit codes: 0 ok · 1 failed, rolled back, healthy · 2 failed AND rollback failed
#             4 refused (local changes on the server)
#
# Database migrations go forward only. A rollback keeps the new tables/columns,
# so migrations must be additive (old code must keep working on the new schema).
set -euo pipefail
REPO=/opt/systemodel
SELF=$(readlink -f "$0")
cd "$REPO"

log() { echo "[deploy $(date +%H:%M:%S)] $*"; }

# True if any of the given paths differ between $FROM and $TO.
changed() { ! git diff --quiet "$FROM" "$TO" -- "$@"; }

wait_ok() { # url seconds
  local i
  for ((i = 0; i < $2; i += 2)); do
    curl -fs --max-time 3 "$1" >/dev/null 2>&1 && return 0
    sleep 2
  done
  log "not ready: $1"; return 1
}

health() {
  wait_ok http://127.0.0.1:3003/ready 60
  wait_ok http://127.0.0.1:3002/ready 60
  bash scripts/health-check.sh
}

build_web() {
  local d=packages/web-client
  (cd "$d" && npx tsc && npx vite build --outDir dist-next --emptyOutDir --logLevel warn)
  # Keep the previous build's hashed chunks for two weeks, so a page loaded
  # before the deploy can still lazy-load what it references.
  if [ -d "$d/dist/assets" ]; then
    mkdir -p "$d/dist-next/assets"
    cp -rp --update=none "$d/dist/assets/." "$d/dist-next/assets/"
    find "$d/dist-next/assets" -type f -mtime +14 -delete
  fi
  rm -rf "$d/dist-prev"
  [ -d "$d/dist" ] && mv "$d/dist" "$d/dist-prev"
  mv "$d/dist-next" "$d/dist"
}

# Move the working tree from $1 to $2 and rebuild/reload what changed.
apply() {
  FROM=$1 TO=$2
  log "checkout $TO (from $FROM)"
  git reset -q --hard "$TO"

  local all=0 reload=()
  if changed pnpm-lock.yaml package.json pnpm-workspace.yaml 'packages/*/package.json'; then
    log "dependencies changed: pnpm install"
    pnpm install --frozen-lockfile
    all=1
  fi
  changed packages/shared-types && all=1
  changed ecosystem.config.cjs && all=1
  [ "${DEPLOY_ALL:-0}" = 1 ] && all=1

  if [ $all = 1 ] || changed packages/api-server packages/diagram-service packages/lsp-server packages/web-client; then
    pnpm --filter @systemodel/shared-types build
  fi
  if [ $all = 1 ] || changed packages/api-server; then
    log "api-server"
    (cd packages/api-server && npx prisma generate >/dev/null)
    if changed packages/api-server/prisma/migrations && git merge-base --is-ancestor "$FROM" "$TO"; then
      log "database migrations"
      (cd packages/api-server && npx prisma migrate deploy)
    fi
    pnpm --filter @systemodel/api-server build
    reload+=(api)
  fi
  if [ $all = 1 ] || changed packages/diagram-service; then
    log "diagram-service"
    pnpm --filter @systemodel/diagram-service build
    reload+=(diagram)
  fi
  if [ $all = 1 ] || changed packages/lsp-server; then
    log "lsp-server"
    pnpm --filter @systemodel/lsp-server build
    reload+=(lsp)
  fi
  if [ $all = 1 ] || changed packages/web-client; then
    log "web-client"
    build_web
  fi
  if changed packages/sysml-pilot ecosystem.config.cjs; then
    log "sysml-pilot"
    bash packages/sysml-pilot/scripts/fetch-pilot.sh
    reload+=(sysml-pilot)
  fi
  if [ $all = 1 ] || changed packages/landing; then
    log "landing"; pnpm --filter @systemodel/landing build
  fi
  if [ $all = 1 ] || changed packages/payanda-lab; then
    log "payanda-lab"; pnpm --filter @systemodel/payanda-lab build
  fi

  if [ ${#reload[@]} -gt 0 ]; then
    local only
    only=$(IFS=,; echo "${reload[*]}")
    log "pm2 reload $only"
    pm2 reload ecosystem.config.cjs --only "$only" --update-env
  fi
}

# Internal entry points, run in a fresh bash so that `set -e` applies inside
# (bash ignores -e in functions called from an `if`).
case "${1:-}" in
  __apply) shift; apply "$@"; exit 0 ;;
  __health) health; exit 0 ;;
esac

CMD=${1:?usage: server-deploy.sh deploy|rollback <sha>}
TARGET=${2:?usage: server-deploy.sh deploy|rollback <sha>}
PREV=$(git rev-parse HEAD)

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  log "refusing: the server working tree has local changes"
  git status --short --untracked-files=no
  exit 4
fi
if [ "$(git branch --show-current)" != master ]; then
  log "refusing: the server checkout is not on branch master"
  exit 4
fi

log "$CMD: $PREV -> $TARGET"
if [ "$PREV" = "$TARGET" ]; then
  log "already running $TARGET"
  bash "$SELF" __health && exit 0
  exit 1
fi

if bash "$SELF" __apply "$PREV" "$TARGET" && bash "$SELF" __health; then
  log "OK: production runs $TARGET ($(git log -1 --format=%s))"
  exit 0
fi

log "FAILED at $TARGET: moving production back to $PREV"
if bash "$SELF" __apply "$TARGET" "$PREV" && bash "$SELF" __health; then
  log "ROLLED BACK: production runs $PREV again and is healthy"
  exit 1
fi
log "ROLLBACK FAILED: production needs attention"
exit 2
