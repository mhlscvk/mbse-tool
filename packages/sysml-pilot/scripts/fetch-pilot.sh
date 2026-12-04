#!/usr/bin/env bash
# Download the pinned SysML v2 Pilot (conda-forge jupyter-sysml-kernel) into lib/.
# Produces lib/jupyter-sysml-kernel-all.jar and lib/sysml.library/. Idempotent.
# Needs: curl, python3, tar with zstd support.
set -euo pipefail

VERSION="0.63.1"
URL="https://conda.anaconda.org/conda-forge/noarch/jupyter-sysml-kernel-${VERSION}-pyhd8ed1ab_0.conda"
SHA256="8da665d2b2131dcfbde62d32926864d0d03a62393ffdf4598efa64e0bc4b2251"

cd "$(dirname "$0")/.."
LIB="lib"
if [ -f "$LIB/VERSION" ] && [ "$(cat "$LIB/VERSION")" = "$VERSION" ] && [ -f "$LIB/jupyter-sysml-kernel-all.jar" ]; then
  echo "pilot $VERSION already present"; exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "downloading pilot $VERSION ..."
curl -fsSL -o "$TMP/k.conda" "$URL"
echo "$SHA256  $TMP/k.conda" | sha256sum -c -
python3 -I -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extract(sys.argv[2], sys.argv[3])" \
  "$TMP/k.conda" "pkg-jupyter-sysml-kernel-${VERSION}-pyhd8ed1ab_0.tar.zst" "$TMP"
mkdir -p "$TMP/pkg"
tar --zstd -xf "$TMP/pkg-jupyter-sysml-kernel-${VERSION}-pyhd8ed1ab_0.tar.zst" -C "$TMP/pkg"

KDIR="$TMP/pkg/share/jupyter/kernels/sysml"
rm -rf "$LIB.new" && mkdir -p "$LIB.new"
cp "$KDIR/jupyter-sysml-kernel-${VERSION}-all.jar" "$LIB.new/jupyter-sysml-kernel-all.jar"
cp -r "$KDIR/sysml.library" "$LIB.new/sysml.library"
echo "$VERSION" > "$LIB.new/VERSION"
rm -rf "$LIB" && mv "$LIB.new" "$LIB"
echo "pilot $VERSION installed in $(pwd)/$LIB"
