#!/bin/sh
# Runs the tests of the packages whose files changed, and nothing else.
#   sh scripts/test-touched.sh            changes against origin/master plus the working tree
#   sh scripts/test-touched.sh --staged   only staged files (the pre-commit hook)
# A change in shared-types, the lockfile or the root config touches every package.
# The full suite (what CI's `test` job runs): bash scripts/dev-setup.sh --check

if [ "$1" = "--staged" ]; then
  files=$(git diff --cached --name-only)
else
  base=$(git merge-base HEAD origin/master 2>/dev/null || echo HEAD)
  files=$( (git diff --name-only "$base"; git ls-files --others --exclude-standard) | sort -u)
fi

api=0; diagram=0; web=0
for f in $files; do
  case "$f" in
    packages/api-server/*) api=1 ;;
    packages/diagram-service/*) diagram=1 ;;
    packages/web-client/*) web=1 ;;
    packages/shared-types/*|pnpm-lock.yaml|pnpm-workspace.yaml|package.json|tsconfig*.json|.husky/*|scripts/test-touched.sh)
      api=1; diagram=1; web=1 ;;
  esac
done

if [ $api = 0 ] && [ $diagram = 0 ] && [ $web = 0 ]; then
  echo "No package with tests changed: nothing to run."
  exit 0
fi

[ $api = 1 ] && { pnpm --filter @systemodel/api-server test || exit 1; }
[ $diagram = 1 ] && { pnpm --filter @systemodel/diagram-service test || exit 1; }
[ $web = 1 ] && { pnpm --filter @systemodel/web-client test || exit 1; }
echo "Tests of the touched packages passed."
