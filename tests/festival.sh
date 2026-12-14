#!/usr/bin/env bash
# Pass a local Festival.byaml template. No service access or uploads.
set -euo pipefail
seed=${1:?Supply a Festival.byaml template}
bin=${2:-Rotationator/bin/Release/net8.0/Rotationator}
dir=$(mktemp -d "${TMPDIR:?Set TMPDIR to a scratch directory}/festival.XXXXXXXX")
trap 'rm -rf "$dir"' EXIT
jq '.Teams = ["Neige", "炎🔥"]' deploy/festival.example.json > "$dir/plan.json"
"$bin" festival "$seed" "$dir/plan.json" "$dir/out.byaml"
node --input-type=module - "$dir/out.byaml" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const file = readFileSync(process.argv[2]);
const start = file.readUInt32BE(8);
const count = file.readUIntBE(start + 1, 3);
const offset = i => start + file.readUInt32BE(start + 4 + 4 * i);
const strings = [];
for (let i = 0; i < count; i++) {
    assert.equal(file.indexOf(0, offset(i)), offset(i + 1) - 1);
    strings.push(file.toString('utf8', offset(i), offset(i + 1) - 1));
}
assert.ok(strings.includes('炎🔥'));
assert.ok(strings.includes('Neige vs 炎🔥!'));
JS
