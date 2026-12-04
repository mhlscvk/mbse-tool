#!/usr/bin/env bash
# Compile the Systemodel wrapper against the pilot jar into prebuilt/sysml-pilot.jar.
# Needs a JDK 21 (javac + jar). Production only needs a JRE and the prebuilt jar.
set -euo pipefail
cd "$(dirname "$0")/.."
PILOT_JAR="${PILOT_JAR:-lib/jupyter-sysml-kernel-all.jar}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
SEP=":"; case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) SEP=";";; esac
javac --release 21 -Xlint:-options -cp "$PILOT_JAR" -d "$OUT" $(find src -name '*.java')
mkdir -p prebuilt
jar --create --file prebuilt/sysml-pilot.jar -C "$OUT" .
echo "built prebuilt/sysml-pilot.jar"
