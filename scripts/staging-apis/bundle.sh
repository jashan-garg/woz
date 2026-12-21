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
    mkdir -p "$out/src/$api-$sha"
    git -C "$repo" archive "$sha" src package.json pnpm-lock.yaml pnpm-workspace.yaml Dockerfile > "$out/tree.tar"
    tar -xf "$out/tree.tar" -C "$out/src/$api-$sha"
done
rm "$out/tree.tar"
cp scripts/staging-apis/main.mjs "$out/src/main.ts"
cd "$out"
cmp src/quote-*/pnpm-lock.yaml src/shipping-*/pnpm-lock.yaml
cp src/quote-*/Dockerfile src/quote-*/package.json src/quote-*/pnpm-*.yaml .
echo 'ENV NODE_OPTIONS="--network-family-autoselection-attempt-timeout=1600"' >> Dockerfile
# Embed build checks in the Dockerfile so stale or incomplete uploads fail their build.
for dir in src/quote-* src/shipping-*; do
    for f in "$dir"/src/*; do
        printf 'RUN echo "%s" | sha256sum -c -\n' "$(shasum -a 256 "$f")" >> Dockerfile
    done
done
