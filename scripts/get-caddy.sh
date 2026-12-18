#!/usr/bin/env bash
# Downloads Caddy (the web server Railpack uses) into .tools/, for the browser tests.
# Checks the download against Caddy's published SHA-512 checksums.
set -euo pipefail

version="2.11.9"
dir="$(dirname "$0")/../.tools"
file="caddy_${version}_linux_amd64.tar.gz"
url="https://github.com/caddyserver/caddy/releases/download/v${version}"

mkdir -p "$dir"
cd "$dir"
curl -fsSLO "$url/$file"
curl -fsSL "$url/caddy_${version}_checksums.txt" | grep " $file\$" | sha512sum -c -
tar -xzf "$file" caddy
rm "$file"
./caddy version
