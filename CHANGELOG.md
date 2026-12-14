# Changelog: rotationator

`git log` stays the source of truth; this file is the readable summary. The early history is
the upstream project (Pretendo, MIT); OpenPak work starts at the fork commit.

## v0.4.0 - 2026-12-14

- Internal Splatfest HTTP API (`uploader/server.mjs`, `deploy/openpak-rotationator-api.container`, `X-Internal-Key` auth) exposing `/healthz`, `/internal/v1/festival/current`, `/internal/v1/festival/dry-run`, and `/internal/v1/festival/publish` for Pakka without exposing BOSS keys outside `rotationator`.

## v0.3.0 - 2026-12-13

- Generate and publish opt-in Wii U Splatfest schedules (`festival` command, `deploy/festival.example.json`, `ROTATIONATOR_FESTIVAL_PLAN` / `ROTATIONATOR_PUBLISH_FESTIVAL`).

## v0.2.3 - 2026-11-04

- `generate` no longer throws "not supported yet" when no phase of the last file contains now: a file that starts in the future is extended from its own start, and a file whose phases are all over starts a fresh schedule at the phase boundary containing now.

## v0.2.2 - 2026-11-03

- Docs only: production state, OpenSplat key variables.

## v0.2.1 - 2026-11-03

- Fix the first run from a file that ran out long ago (the last file Nintendo served ends in a 10 year phase):
  the base time is moved forward to the phase boundary containing now instead of the start of that phase, so
  the new schedule no longer starts in 2023. Docs: how the seed was obtained and the production state.

## v0.2.0 - 2026-11-01

- After a successful upload the run also writes `/data/schedule.json`, the JSON twin of the schedule, which the Splatoon
  game server reads to close lobbies at each rotation-phase boundary. Go-live steps in `docs/deploy.md`.

## v0.1.0 - 2026-11-01

- OpenPak fork: container image, Node uploader (nn-boss management gRPC, the `boss file create` call) for the three Splatoon BOSS apps, tag-driven ghcr release
