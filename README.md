# Rotationator

OpenPak's Splatoon 1 (Wii U) stage rotation generator.

| | |
| --- | --- |
| Network | Wii U |
| Role | Generates a fresh `VSSetting.byaml` on a schedule and uploads it to the BOSS server |
| Depends on | [`nn-boss`](https://github.com/openpak/nn-boss) (management gRPC) |
| Image | `ghcr.io/openpak/rotationator` |
| Based on | [Pretendo `Rotationator`](https://github.com/PretendoNetwork/Rotationator) by OatmealDome (MIT) |
| Licence | MIT |

## What it does

Each run takes the previous schedule, has Rotationator build a new one (4 hour phases,
30 days ahead, rebased to the current phase), and uploads it to nn-boss for the three Splatoon
BOSS app ids (`bb6tOEckvgZ50ciH`, `rjVlM7hUXPxmYQJh`, `zvGSM4kOrXpkKnpT`, task `schdat2`). That is the same
call as `boss file create <app> schdat2 --name VSSetting.byaml --type AppData --notify-new app`.
The new schedule is kept in `/data/last.byaml` for the next run.

It also provides a Splatfest `Festival.byaml` generator (`festival` command) and an optional
internal HTTP API (`uploader/server.mjs`) so Pakka can validate, dry-run, and publish
staff-approved Wii U Splatfests to `optdat2` without holding BOSS keys.

## Run

See [Deploy](docs/deploy.md). Settings are `ROTATIONATOR_*` environment variables, listed there.

## Docs

- [Deploy](docs/deploy.md)
- [Provenance](docs/provenance.md)

## Licence

MIT. See [LICENSE](LICENSE). Original work copyright OatmealDome.

## Offline legacy schedule fixture

Use the .NET 8 CLI for a local parser test. Supply a new output path and a UTC start
time, or omit `--start` to begin now.

```sh
dotnet build Rotationator -c Release
bin=Rotationator/bin/Release/net8.0/Rotationator
"$bin" legacy-fixture "$TMPDIR/legacy.byaml" --count 6
"$bin" info "$TMPDIR/legacy.byaml"
bash tests/legacy.sh
```

Set `TMPDIR` to a writable scratch directory first. The test also requires Bash and jq.
The command writes a big-endian BYAML v1 container with schedule field `Version = 0`,
1–32 four-hour phases, stage IDs 0–4, Turf War and Splat Zones. Posting is disabled.
This synthetic schedule has no weapon unlocks. It checks serialization and reloads
every phase. It does not certify game acceptance or publish a BOSS task. Keep the
fixture outside the production rotation directory. Never substitute it for a live schedule.
