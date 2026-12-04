#!/usr/bin/env bash
# PM2 entry point (ecosystem.config.cjs: name sysml-pilot).
set -euo pipefail
cd "$(dirname "$0")/.."
SEP=":"; case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) SEP=";";; esac
exec java ${PILOT_JAVA_OPTS:--Xms128m -Xmx512m} \
  -cp "prebuilt/sysml-pilot.jar${SEP}lib/jupyter-sysml-kernel-all.jar" \
  com.systemodel.pilot.PilotServer
