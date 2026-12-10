# The mock floor

The site speaks to machines over MQTT. The mock floor is the other side of that wire: a program that plays every machine of the tutorial floor with the messages a real one sends, so one laptop runs the whole line. A mock and a real machine look the same to the site: swap a mock for real hardware under the same serial number and the site carries on as before.

```
mock/
  main.ts              plays the tutorial floor, or one machine with --machine
  floor.ts             the conveyor the stations share
  machines/
    machine.ts         what every machine does on the wire
    printer.ts         a Bambu P1S: its reports, requests and SD card over FTPS
    gantry.ts          the plate gantry over the printer row
    station.ts         a conveyor station on the line spec: edging, mounting, inspecting
    share.ts           how a station reads job files from the site's share over SMB
  hands.ts             a person's hands: set a plate on the conveyor
```

`docker compose up` starts it as the `machines` service (`npx tsx mock/main.ts`). A deployed site set to run the mock floor runs it from the same image as the app.

## Printer

[`printer.ts`](machines/printer.ts) plays a Bambu P1S as the site meets it through the bridge, after long-tail-mqtt-printer's simulated printer. It speaks Bambu's own JSON on `.../request` and `.../report`, says `1` or `0` on `.../bridge`, and serves its SD card ([`printer-card.ts`](machines/printer-card.ts)) over implicit FTPS on the port `BAMBU_FTPS_PORTS` gives it, user `bblp`, the code in `BAMBU_ACCESS_CODES`.

| It hears | It does |
|---|---|
| FTPS `STOR cache/<name>` | Keeps the file's name, size and sha256 on its card; `DELE` forgets it |
| `pushing.pushall` | A full `push_status` report |
| `print.project_file` naming a file on its card | Acks under the request's `sequence_id`, names the job (`subtask_name`), heats and levels (`stg_cur` 2, 1, 7), lays eight layers and reports `FINISH`. Busy, it refuses with `err_code` 84033544; a file not on its card is refused |
| `print.pause`, `print.resume`, `print.stop` | `PAUSE`; `RUNNING` with `print_error` cleared; `FAILED` |
| `print.print_speed`, `system.ledctrl` | Acks, as a P1S does |

A print runs `PRINT_SECONDS`. Each printer's spool lasts `SPOOL_PRINTS` prints; the print after the last one pauses at half way with `print_error` 134184977 (`07FF-8011`), and a resume reloads the spool. Between changes it sends only the fields that changed, and its temperatures every 30 seconds, as a P1S keeps reporting.

```mermaid
sequenceDiagram
  participant S as Site (printerTwin, gateway)
  participant P as Mock P1S
  S->>P: FTPS STOR cache/A-1042-1.gcode.3mf
  P-->>S: 226
  S->>P: request print.project_file {sequence_id, url: file:///sdcard/cache/A-1042-1.gcode.3mf}
  P-->>S: report ack {sequence_id, result: success}
  P-->>S: report push_status subtask_name, RUNNING, stg_cur 2 1 7
  P-->>S: report push_status mc_percent, layer_num
  P-->>S: report push_status FINISH
  S->>P: FTPS DELE cache/A-1042-1.gcode.3mf (after the harvest)
```

## Gantry

[`gantry.ts`](machines/gantry.ts) moves plates and speaks the line spec, like the stations, on `line/v1/{site}/gantry/{host-eqp,eqp-host}/{serial}/{commands,events,telemetry}`. It takes one action at a time.

| It hears `process_job_create` with `recipe.process_parameters.action` | It does |
|---|---|
| `SWAP` (`target_machine_id`, and the unit's `carrier_id`, the plate expected) | Lifts the printed plate, seats a blank one, then sets the printed plate on the outfeed |
| `LOAD` (`target_machine_id`) | Seats a blank plate and names it |
| `UNLOAD` (`target_machine_id`, and the unit's `carrier_id`) | Lifts the plate onto the outfeed |

It says `ready_for_work` after BIRTH, after every action, and with its heartbeat while idle. Each action is acknowledged at once (`ACCEPTED`, or `REJECTED` with `INVALID_PAYLOAD`), then reported: `process_start` with the plate read at pick, `processing_event_occurred` `TRAY_PICKED`, `EMPTY_TRAY_PLACED` and `TRAY_ON_OUTFEED` numbered from 1, `process_end` with `payload.placed_carrier_id`, and `product_exit`. A repeated job gets its stored acknowledgement again and runs once. The printed plate enters the conveyor at the first station.

```mermaid
sequenceDiagram
  participant S as Site (gantryTwin via gateway)
  participant G as Mock gantry
  G-->>S: connection_status BIRTH, ready_for_work
  S->>G: process_job_create {recipe.process_parameters {action SWAP, target_machine_id}, units[0].carrier_id}
  G-->>S: process_job_create_ack ACCEPTED
  G-->>S: process_start {carrier_id read at pick}
  G-->>S: processing_event_occurred TRAY_PICKED, EMPTY_TRAY_PLACED, TRAY_ON_OUTFEED
  G-->>S: process_end COMPLETED PASS {placed_carrier_id}
  G-->>S: product_exit NORMAL_TRANSFER
  S->>G: event_receipt (start, end, exit)
  G-->>S: ready_for_work
  Note over G: the printed plate rides CONVEYOR_SECONDS to the first station
```

## Stations

[`station.ts`](machines/station.ts) plays a station on the line spec. Each station is named on the wire by its UUID, and speaks on `line/v1/site-1/line-01/eqp-host/<uuid>/{events,telemetry}`, taking commands on `.../host-eqp/<uuid>/commands`. Every message carries the spec's full envelope. At connect it sends a retained `connection_status` BIRTH and leaves a Last Will that reads OFFLINE; a HEARTBEAT follows every 60 seconds, and a clean stop sends GRACEFUL_SHUTDOWN.

| It hears | It does |
|---|---|
| A carrier arriving on the conveyor | Publishes `product_entry_scan` with `carrier_id` and waits for the job |
| `process_job_create` with `processing_mode: PROCESS` | Reads each file in `recipe.artifacts` from the share ([`share.ts`](machines/share.ts), with `smbclient`) and checks its `sha256`, acknowledges (`responding_to_uuid` the job's `message_id`), starts, works for `STATION_SECONDS`, reports the end with `PASS` and a measured value, and passes the carrier on. A file it cannot read or that does not match is acknowledged `REJECTED` with `RECIPE_UNAVAILABLE`, and the carrier leaves as `REJECTED_ENTRY`. Up to `STATION_CAPACITY` carriers are worked at once |
| `process_job_create` with `processing_mode: BYPASS` | Acknowledges and lets the carrier go on untouched as `BYPASS_TRANSFER` |
| A job sent again (`retry` above 0, same `message_id`) | Takes it once |
| `event_receipt` | Nothing: the mock keeps no outbox |

A carrier that fails or is refused leaves as `MANUAL_REMOVAL` or `REJECTED_ENTRY` and goes to the bench: `BENCH_SECONDS` later it is back on the conveyor upstream of the first station, as a reviewer sets it after a manual cleanup. A carrier lost to a station fault leaves the line.

```mermaid
sequenceDiagram
  participant T as Mock station
  participant S as Site (plateIn, plateNote, plateOut)
  Note over S: the order's need for this station is already parked
  Note over T: the carrier arrives after CONVEYOR_SECONDS
  T-->>S: product_entry_scan {carrier_id, scan_status: READ}
  S->>T: event_receipt {responding_to_uuid: scan}
  Note over S: the scan claims the parked need
  S->>T: process_job_create {process_job_id, recipe, units}
  Note over T: reads each file over SMB, checks its sha256
  T-->>S: process_job_create_ack {result: ACCEPTED}
  T-->>S: process_start
  S->>T: event_receipt {responding_to_uuid: start}
  T-->>S: process_end {outcome: PASS}
  S->>T: event_receipt {responding_to_uuid: end}
  T-->>S: product_exit {departure_reason: NORMAL_TRANSFER}
  S->>T: event_receipt {responding_to_uuid: exit}
  Note over S: the exit resolves the need; the order parks the next one
```

The conveyor ([`floor.ts`](floor.ts)) is no machine: it is the time a carrier takes to ride from the gantry to `edging`, then `mounting`, then `inspecting`, then off the line. Each ride takes `CONVEYOR_SECONDS`.

The share login comes from `SHARE_USER` and `SHARE_PASSWORD`, and `SHARE_HOSTS` maps the host a UNC path names to the address the mock reaches (`*:share` in compose, `*:127.0.0.1` on a deployed site).

## Mischief

Each of these makes one thing go wrong once, so every exception path of the site can be watched on a laptop. Set them in `.env` or on the `machines` service.

| Variable | Example | What happens |
|---|---|---|
| `PRINT_SECONDS`, `GANTRY_SECONDS`, `STATION_SECONDS` | `120`, `2`, `3` | How long a print, a move and a station job take |
| `CONVEYOR_SECONDS` | `6` | How long a carrier rides between machines; the floor takes about ten minutes |
| `BENCH_SECONDS` | `15` | How long a carrier taken off the line waits before it goes back on upstream |
| `STATION_CAPACITY` | `2` | Carriers each station works at once (1 by default) |
| `SPOOL_PRINTS` | `8` | Prints per spool before `filament-out`; `0` is an endless spool |
| `PRINTER_ALARMS` | `p1s-02:0300-8008@40` | That printer pauses its first print at 40 percent with that `print_error` (or `filament-out`) |
| `GANTRY_REFUSES` | `1` | The gantry refuses that many moves before it takes one |
| `GANTRY_EMPTY_BEDS` | `1` | That many pickups fail with `no-part-on-bed` |
| `GANTRY_WRONG_TRAYS` | `1` | That many pickups read a different plate than the site expected |
| `STATION_FAILS` | `inspect-01:A-1043` | That station fails the carrier of that order's first unit once, with its defect code |
| `STATION_PAUSES` | `mount-01:A-1042` | That station pauses on that order's first unit once, under a `WARNING` alarm, then finishes |
| `STATION_FAULTS` | `edge-01:A-1042` | That station faults mid-job on that order's first unit once, under a `CRITICAL` alarm, and the carrier is lost |

[`main.ts`](main.ts) parses each one and fails at start on a malformed entry.

## A person's hands

On a real line a person sets a plate on the conveyor by hand, after lifting it off a printer while the gantry is down, say. The mock takes the same act over HTTP when `HANDS_PORT` is set (3002 in compose, published on `HANDS_HOST_PORT`, 3702):

```bash
curl -XPOST localhost:3702/conveyor -H 'content-type: application/json' -d '{"carrierId":"PL-HAND01"}'
```

The plate goes on upstream of the first station and rides the conveyor like any other.

## Play one more machine

A machine provisioned from the dashboard needs a player. `--machine` names it and `--address` gives its serial number; the mock copies the first machine of the same process (`--process`, `print` by default):

```bash
docker compose run -d --no-deps machines npx tsx mock/main.ts --machine p1s-04 --address PRN-004
```

## Read more

- [Machines on the wire](../docs/machines.md): every topic, the commands sent by hand, and each lifecycle message by message.
- [`docs/machine-streams/`](../docs/machine-streams/): the recorded stream of each lifecycle, checked against these mocks by `tests/unit/docs/machine-streams.test.ts`.
- [Machines resolve rows too](https://hotmesh.io/blog/machines-resolve-rows-too) and [It's Alive: digital twins](https://hotmesh.io/blog/its-alive-introducing-digital-twins).
