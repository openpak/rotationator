# Deploy: rotationator

Image `ghcr.io/openpak/rotationator` on tag. Runs as a oneshot unit fired by a systemd timer.

| Variable | Default | Purpose |
| --- | --- | --- |
| `ROTATIONATOR_GRPC_APIKEY` | `PN_BOSS_CONFIG_GRPC_BOSS_SERVER_API_KEY` | nn-boss management key; the shared deploy `.env` already has it |
| `ROTATIONATOR_GRPC_HOST` | `openpak-nn-boss:20081` | nn-boss gRPC |
| `ROTATIONATOR_APP_IDS` | the three Splatoon ids | comma list of BOSS app ids |
| `ROTATIONATOR_NPDI_URL` / `_HOST` | `http://openpak-nn-boss:20080` / `npdi.cdn.openpak.org` | first-run download and festival texture checks |
| `ROTATIONATOR_WIIU_AES_KEY` / `_HMAC_KEY` | `PN_BOSS_CONFIG_BOSS_WIIU_*` | BOSS keys, for first-run seeding and regional texture downloads on festival publication |
| `ROTATIONATOR_PHASE_HOURS` / `_SCHEDULE_DAYS` | 4 / 30 | Rotationator options |
| `ROTATIONATOR_DRY_RUN` | unset | `1` generates but does not upload |

`/data` holds `schedule.json` (written after each successful upload; the game server reads it, see below), `last.byaml` (the previous schedule) and an optional `overrides.json`
(upstream phase override format).

## Prerequisites on the BOSS side

nn-boss encrypts every upload with the Wii U BOSS AES and HMAC keys
(`PN_BOSS_CONFIG_BOSS_WIIU_AES_KEY`, `..._HMAC_KEY`). They are console-dumped and set on
production since 2026-11-03.

### Seed (how the first schedule was obtained)

The first run needs a starting `VSSetting.byaml`. The seed is the last file Nintendo served
for Splatoon: nn-boss ships the archived encrypted copies (`seeding/files/1546`, `1547`, `1790`
`.enc.VSSetting.byaml`, from Pretendo's BOSS archive) and `npm run cli -- import seed` (inside the
container: `node dist/cli/cli.js import seed` with `PN_BOSS_CLI_*` set, and `seeding/` linking to the
image's `files/` and `tasksheets/`) stores them, decrypting with the keys and re-encrypting on serve.
The rotationator then downloads the newest served `VSSetting.byaml` from nn-boss, decrypts it with
the same keys and writes it to `/data/last.byaml` on the first run. Nothing is built by hand.

Caveat: uploading a file named `VSSetting.byaml` soft-deletes the previous one, so after the first
upload the original seed is no longer served. If `last.byaml` is lost, re-run the seed import and
delete `/data/last.byaml` to start over; the generator continues from the phase that contains now.

### Production state (2026-11-03)

Live: the keys are set, nn-boss is seeded, the first run uploaded data IDs for all three app ids and wrote
`schedule.json`, `openpak-splatoon` mounts the volume at `/rotation:ro` (log: `Rotation: phase N began`), and
`openpak-rotationator.timer` is enabled. OpenSplat (`openpak-splatnet`) reads the same file from nn-boss and
decrypts it, so it needs `PN_SPLATOON_WEBSITE_BOSS_AES_KEY` and `..._HMAC_KEY` (same values as the nn-boss keys)
in `~/openpak/deploy/splatnet.env`.

## Cadence

Pretendo's tool builds a 30 day schedule per run; the timer runs weekly, so the schedule
always has more than three weeks left. Rotationator throws if the last file has run out,
so do not let the timer lapse for more than 30 days.

## Going live

The quadlet `openpak-rotationator.container` and the weekly `openpak-rotationator.timer`
(Mondays 03:00 UTC) are installed from `deploy/`; enable the timer only after the steps below.
The BOSS keys exist and nn-boss is seeded (see above). Check that
nn-boss serves the Splatoon `schdat2` and `optdat2` tasksheets before trusting an upload.

Steps:

1. Set `PN_BOSS_CONFIG_BOSS_WIIU_AES_KEY` and `PN_BOSS_CONFIG_BOSS_WIIU_HMAC_KEY` in
   `~/openpak/deploy/.env` (console-dumped, md5-checked by nn-boss) and restart `openpak-nn-boss`.
2. Seed the first schedule: either let the first run decrypt the served file with those keys,
   or copy a plaintext `VSSetting.byaml` to the `openpak-rotationator-data` volume as `last.byaml`.
3. `systemctl --user start openpak-rotationator.service`, check the log shows three data IDs,
   then `systemctl --user enable --now openpak-rotationator.timer`.

## Game-server side of the rotation

`schedule.json` is the JSON twin of the uploaded `VSSetting.byaml` (`DateTime` base plus
`Phases[]` with `Time` hours, `RegularRule/Stages`, `GachiRule/Stages`). The Splatoon NEX container
(`openpak-splatoon`, nex image) mounts the volume read-only at `/rotation` and reads
`/rotation/schedule.json` (`SPLATOON_ROTATION_FILE` overrides). At every phase boundary it closes
participation on the regular and ranked lobbies that began in an earlier phase, so a lobby never carries
players across a rotation change. With no file the game server does nothing rotation-related, which is the
state today.

### Go-live, in order (waits on the console-dumped BOSS keys)

1. Set `PN_BOSS_CONFIG_BOSS_WIIU_AES_KEY` and `PN_BOSS_CONFIG_BOSS_WIIU_HMAC_KEY` in `~/openpak/deploy/.env`,
   restart `openpak-nn-boss`. Check `schdat2` and `optdat2` tasksheets answer 200 (nn-boss seeding).
2. Seed `/data/last.byaml`: place a plaintext `VSSetting.byaml`, or let the first run decrypt the served one.
3. `systemctl --user start openpak-rotationator.service`; the log shows three data IDs and
   `wrote /data/schedule.json`.
4. Add `Volume=openpak-rotationator-data:/rotation:ro` to the `openpak-splatoon` quadlet and restart it
   (`podman logs openpak-splatoon` then shows `Rotation: phase N began` within 15 seconds).
5. `systemctl --user enable --now openpak-rotationator.timer`.

Step 4 can be done before 1 to 3 (the file is simply absent); it is left for go-live so the splatoon
container is not restarted for nothing. The volume does not exist until the first run creates it.

## Splatfest one-shot

Run a separate one-shot with the same network, BOSS settings and data volume.
Mount a copy of the [sample plan](../deploy/festival.example.json) and set
`ROTATIONATOR_FESTIVAL_PLAN` to its absolute container path. Choose a fresh
four-digit festival ID (1000–9999), two distinct short team names (12 characters maximum),
three distinct stage IDs from 0 to 15 and four ordered UTC timestamps.
The generator reads the previous Festival.byaml from optdat2, replaces its
dates, teams, stages and news, and validates the output by reading it back.
News uses the same English lines in every locale. Artwork and team colours stay
unchanged. Check that the existing design is suitable before publication.

Both publishing paths fetch the latest HapTexture.bfres and PanelTexture.bfres
for each region and check all six files before any upload. The game expects their
internal names to contain the same four-digit ID as Festival.byaml. A mismatch can
leave the Regular Battle lobby asking for news repeatedly. Only the ID fields in
the supported BFRES string tables change. Unknown layouts stop publication.
The publisher uploads changed textures before the event file in each region.
These writes are sequential and can briefly expose mixed IDs. A network failure
can leave a partial update. Retry the same plan before the start time, then verify
all three files in each region. The reported data IDs refer to Festival.byaml.

A dry run generates the event file only. It cannot certify the live textures.
Run `node --test tests/*.test.mjs` for synthetic publication tests. After a Release
build, `bash tests/festival.sh /path/to/Festival.byaml` checks UTF-8 byte offsets
using an operator-provided template. It requires Bash, jq, Node and a writable TMPDIR.

The default is a dry run to /data/festival-next.byaml. Review that file first.
For a planned event, repeat with ROTATIONATOR_PUBLISH_FESTIVAL=1 and a future
start. ROTATIONATOR_DRY_RUN=1 always vetoes uploads.
Keep these options out of the weekly rotation timer. The festival uses separate
files and never replaces schedule.json. OpenSplat reads the published event
from BOSS starting at Announce. Verify the news and the lobby on a current client.

## Internal Splatfest HTTP API (`openpak-rotationator-api`)

For Pakka-driven dry-runs and staff-approved publishing, run the same image with
`Exec=node /app/uploader/server.mjs` (see [`deploy/openpak-rotationator-api.container`](../deploy/openpak-rotationator-api.container)).
Keep it strictly on the internal Podman network (`openpak.network`, no published port).

| Variable | Default | Purpose |
| --- | --- | --- |
| `ROTATIONATOR_API_ADDR` | `0.0.0.0:20260` | internal HTTP listen address |
| `ROTATIONATOR_API_KEY` | required (≥32 bytes) | shared `X-Internal-Key` secret with Pakka |

Routes:

- `GET /healthz` — unauthenticated liveness check (`200 ok`)
- `GET /internal/v1/festival/current` — latest festival published through the API (`{"current": ...}`)
- `POST /internal/v1/festival/dry-run` — validates plan and runs `Rotationator.dll festival` into `/data/festival-next.byaml` without uploading (`requires X-Internal-Key`)
- `POST /internal/v1/festival/publish` — validates future start, generates `Festival.byaml`, synchronizes texture IDs and uploads to all three regional `optdat2` BOSS apps, updates `/data/festival-last.byaml` and `/data/festival-current.json` (`requires X-Internal-Key`)

Concurrent festival runs are serialized in-process, and weekly rotation files (`last.byaml`, `schedule.json`) are never modified.
