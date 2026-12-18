#!/usr/bin/env bash
# Makes the page's app screenshots in AVIF and PNG, at two widths, light and dark.
# Needs ImageMagick 7 and ffmpeg (with libaom).
# Usage: scripts/make-images.sh <path to the app repo's app/src/test/screenshots>
set -euo pipefail

src="$1"
out="$(dirname "$0")/../src/images"
mkdir -p "$out"

for name in setup_picker today_idle setup_reminders_surprise person stats_month privacy \
  people_list milestone setup_welcome setup_contacts setup_notifications settings_your_times; do
  for mode in light dark; do
    for width in 300 600; do
      base="$out/${name//_/-}-$mode-$width"
      magick "$src/${name}_$mode.png" -resize "${width}x" -strip "$base.png"
      ffmpeg -loglevel error -y -i "$base.png" -c:v libaom-av1 -still-picture 1 -crf 30 -pix_fmt yuv444p "$base.avif"
      magick "$base.png" -colors 256 -define png:compression-level=9 "PNG8:$base.png"
    done
  done
done
