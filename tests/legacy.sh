#!/usr/bin/env bash
set -eu
bin=${1:-Rotationator/bin/Release/net8.0/Rotationator}
dir=$(mktemp -d "${TMPDIR:?Set TMPDIR to a scratch directory}/legacy.XXXXXXXX")
trap 'rm -rf "$dir"' EXIT
for n in 1 6 32; do
  "$bin" legacy-fixture "$dir/$n" --start 2026-12-14T01:00:00+01:00 --count "$n"
  "$bin" info "$dir/$n" | jq -e --argjson n "$n" '.phaseCount == $n and .phaseDuration == 4 and (.baseDateTime | startswith("2026-12-14T00:00:00"))'
done
for n in 0 33; do
  if "$bin" legacy-fixture "$dir/bad" --count "$n" 2>/dev/null; then exit 1; fi
  test ! -e "$dir/bad"
done
if "$bin" legacy-fixture "$dir/1" 2>/dev/null; then exit 1; fi
"$bin" info "$dir/1" | jq -e '.phaseCount == 1'
