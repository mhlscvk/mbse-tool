#!/usr/bin/env bash
# Headless setup for a fresh clone: Claude cloud sessions, CI-like shells,
# a new laptop. No Docker, no database, no .env files: the unit tests mock
# Prisma and set their own environment.
#
#   bash scripts/dev-setup.sh            install + generate (enough to run tests)
#   bash scripts/dev-setup.sh --check    ... then typecheck + run all tests (what CI's `test` job does)
#   bash scripts/dev-setup.sh --pilot    ... also fetch the pinned SysML pilot and compile it (needs JDK 21,
#                                          curl, python3, tar with zstd)
#
# Needs network access to registry.npmjs.org and Prisma's engine download
# (binaries.prisma.sh); --pilot also needs conda.anaconda.org.
# For running the app locally with a database, use scripts/setup.sh instead.
set -euo pipefail
cd "$(dirname "$0")/.."

CHECK=0 PILOT=0
for a in "$@"; do
  case "$a" in
    --check) CHECK=1 ;;
    --pilot) PILOT=1 ;;
    *) echo "unknown option: $a (use --check, --pilot)" >&2; exit 2 ;;
  esac
done

step() { echo; echo "== $*"; }

step "Prerequisites"
command -v node >/dev/null || { echo "node is required (>= 20.10; CI and production use 22)" >&2; exit 1; }
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 20 ] || { echo "node >= 20.10 required, found $(node -v)" >&2; exit 1; }
if ! command -v pnpm >/dev/null; then
  echo "pnpm not found: enabling it through corepack (package.json pins pnpm@9)"
  corepack enable
fi
echo "node $(node -v), pnpm $(pnpm -v)"

step "Install dependencies (lockfile is authoritative)"
pnpm install --frozen-lockfile

step "Build shared-types (used by every package)"
pnpm --filter @systemodel/shared-types build

step "Generate the Prisma client (types only; no database is contacted)"
pnpm --filter @systemodel/api-server exec prisma generate

if [ "$PILOT" = 1 ]; then
  step "SysML pilot (pinned 0.63.1)"
  command -v javac >/dev/null || { echo "--pilot needs a JDK 21 (javac)" >&2; exit 1; }
  bash packages/sysml-pilot/scripts/fetch-pilot.sh
  bash packages/sysml-pilot/scripts/build.sh
fi

if [ "$CHECK" = 1 ]; then
  step "Typecheck"
  for p in api-server diagram-service lsp-server web-client; do
    echo "tsc $p"
    (cd "packages/$p" && npx tsc --noEmit -p .)
  done
  step "Tests"
  pnpm --filter @systemodel/api-server test
  pnpm --filter @systemodel/diagram-service test
  pnpm --filter @systemodel/web-client test
fi

step "Ready"
cat <<'EOF'
Tests:      pnpm --filter @systemodel/api-server test   (also diagram-service, web-client)
Typecheck:  cd packages/<pkg> && npx tsc --noEmit -p .
Rules:      work on a branch, open a PR to master (master is protected); see CLAUDE.md → "Working in this repo".
EOF
