#!/bin/sh
# Run from Woz. Build a clean Railway upload from two immutable Git trees.
set -eu
out=${1:?output folder}
mkdir "$out"
for api in quote shipping; do
    case "$api" in
        quote) repo=../woz-demo-api; ref=${2:?quote revision} ;;
        shipping) repo=../woz-shipping-demo; ref=${3:?shipping revision} ;;
    esac
    sha=$(git -C "$repo" rev-parse --verify "$ref^{commit}")
    mkdir -p "$out/src/$api"
    git -C "$repo" archive "$sha" src package.json pnpm-lock.yaml pnpm-workspace.yaml Dockerfile > "$out/tree.tar"
    tar -xf "$out/tree.tar" -C "$out/src/$api"
    printf %s "$sha" > "$out/src/$api/revision"
done
rm "$out/tree.tar"
cd "$out"
cmp src/quote/pnpm-lock.yaml src/shipping/pnpm-lock.yaml
cp src/quote/Dockerfile src/quote/package.json src/quote/pnpm-*.yaml .
cp "$OLDPWD/scripts/staging-apis/main.mjs" src/main.ts
