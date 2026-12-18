# The mock floor

The site speaks to machines over MQTT. The mock floor is the other side of that wire: a program that plays every machine of the tutorial floor with the messages a real one sends, so one laptop runs the whole line. A mock and a real machine look the same to the site: swap a mock for real hardware under the same serial number and the site carries on as before.

```
mock/
  main.ts              plays the tutorial floor, or one machine with --machine
  floor.ts             the conveyor the stations share: station order and moves
  machines/
    machine.ts         what every machine does on the wire
    printer.ts         a Bambu P1S: its reports, requests and SD card over FTPS
    gantry.ts          the plate gantry over the printer row
    station.ts         a conveyor station on the line spec: mounting, edging, inspecting
    share.ts           how a station reads job files from the site's share over SMB
```

`docker compose up` starts it as the `machines` service (`npx tsx mock/main.ts`). A deployed site set to run the mock floor runs it from the same image as the app.

## Printer

[`printer.ts`](machines/printer.ts) plays a Bambu P1S, after long-tail-mqtt-printer's simulated printer. It hosts its own MQTT broker ([`printer-broker.ts`](machines/printer-broker.ts)) on the port `BAMBU_MQTT_PORTS` gives it, user `bblp`, the code in `BAMBU_ACCESS_CODES`, and speaks Bambu's own JSON on `device/<serial>/request` and `device/<serial>/report`; the site's connector carries both onto the site broker and says `1` or `0` on `.../bridge`. It serves its SD card ([`printer-card.ts`](machines/printer-card.ts)) over implicit FTPS on the port `BAMBU_FTPS_PORTS` gives it, user `bblp`, the code in `BAMBU_ACCESS_CODES`.

| It hears | It does |
|---|---|
| FTPS `STOR cache/<name>` | Keeps the file's name, size and sha256 on its card; `DELE` forgets it |
| `pushing.pushall` | A full `push_status` report |
| `print.project_file` naming a file on its card | Acks under the request's `sequence_id`, names the job (`subtask_name`), heats and levels (`stg_cur` 2, 1, 7), lays eight layers and reports `FINISH`. Busy, it refuses with `err_code` 84033544; a file not on its card is refused |
| `print.pause`, `print.resume`, `print.stop` | `PAUSE`; `RUNNING` with `print_error` cleared; `FAILED` |
| `print.print_speed`, `system.ledctrl` | Acks, as a P1S does |

A print runs `PRINT_SECONDS`, or its trial's pace. A trial's print may pause with `print_error` `0300-8008` at 40%, run out of filament with `07FF-8011` at half way, or fail at 60%, as its program says. Between changes it sends only the fields that changed, and its temperatures every 30 seconds, as a P1S keeps reporting.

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

[`gantry.ts`](machines/gantry.ts) moves plates as the print orchestrator of Message Definitions v0.3.0, on `line/v1/{site}/gantry/{host-eqp,eqp-host}/{serial}/{commands,events,telemetry}`. It takes one action at a time.

| It hears `schedule_gantry` with `action_type` | It does |
|---|---|
| `unload` (`printer_location`, `carrier_id` the plate expected, `allow_swap: true`) | Lifts the printed plate and seats a blank in the same visit, reports both in `product_unload` (`action_type: swap`, `placed_carrier_id`), scans the blank (`product_entry_scan`), then sets the printed plate on the outfeed (`product_exit`) |
| `load` (`printer_location`, `carrier_id: null`) | Seats a blank plate and scans it |

Each request is acknowledged at once with `schedule_gantry_ack`, echoing `action_id`, `printer_id`, `printer_location` and `carrier_id` (`ACCEPTED`, or `REJECTED` with `INVALID_PAYLOAD`). Every report names the action by `action_id`. A repeated request gets its stored acknowledgement again and runs once. It sends no `ready_for_work`: the site sends the next action once this one is reported. A trial fault raises `alarm_occurred` naming the action: `GANTRY-NO-PART` with nothing moved, or `GANTRY-JAM` with the plate it held.

```mermaid
sequenceDiagram
  participant S as Site (gantryTwin via gateway)
  participant G as Mock gantry
  G-->>S: connection_status BIRTH
  S->>G: schedule_gantry {action_id, printer_location, action_type unload, allow_swap true, carrier_id}
  G-->>S: schedule_gantry_ack ACCEPTED
  G-->>S: product_unload {action_type swap, carrier_id taken off, placed_carrier_id}
  G-->>S: product_entry_scan {placed plate, READ}
  G-->>S: product_exit NORMAL_TRANSFER
  S->>G: event_receipt (unload, scan, exit)
  Note over G: the printed plate rides the conveyor to the station its next need names
```

## Stations

[`station.ts`](machines/station.ts) plays a station on the line spec. Each station is named on the wire by its UUID, and speaks on `line/v1/site-1/<fleet>/eqp-host/<uuid>/{events,telemetry}`, taking commands on `.../host-eqp/<uuid>/commands`. Every message carries the spec's full envelope. At connect it sends a retained `connection_status` BIRTH and leaves a Last Will that reads OFFLINE; a HEARTBEAT follows every 60 seconds, and a clean stop sends GRACEFUL_SHUTDOWN.

| It hears | It does |
|---|---|
| The conveyor bringing a carrier to its entry (`sim/v1/<site>/conveyor/<process>`) | Its reader scans the carrier: publishes `product_entry_scan` with `carrier_id` on its own events topic and waits for the job. A carrier it already holds, or scanned less than a minute ago and still waits on, is not scanned again |
| `process_job_create` with `processing_mode: PROCESS` | Reads each file in `recipe.artifacts` from the share ([`share.ts`](machines/share.ts), with `smbclient`) and checks its `sha256`, acknowledges (`responding_to_uuid` the job's `message_id`), starts, works for `STATION_SECONDS`, reports the end with `PASS` and a measured value, and passes the carrier on. A file it cannot read or that does not match is acknowledged `REJECTED` with `RECIPE_UNAVAILABLE`, and the carrier leaves as `REJECTED_ENTRY`. Up to `STATION_CAPACITY` carriers are worked at once |
| Its own start, at a station that glues (mounting) | Scans its liner `LINER-<station>` into bay `G1` as `input_material_received`, and scans it again every 10 seconds until the site accepts it ([`glue-bay.ts`](machines/glue-bay.ts)) |
| `input_material_received_ack` | `ACCEPTED`: dispenses from the liner until `valid_until`. Until then a `PROCESS` job is acknowledged `REJECTED` with `MATERIAL_NOT_APPROVED`, and the carrier leaves as `REJECTED_ENTRY`. Its `consumed_lots` leave glue out, since the site links it |
| `process_job_create` with `processing_mode: BYPASS` | Acknowledges and lets the carrier go on untouched as `BYPASS_TRANSFER` |
| `process_job_create` with `processing_mode: REJECT` | With a reject area (`rejectArea` on its definition), acknowledges, diverts the plate off the line and reports `reject_complete`; without one, bypasses it as `BYPASS_TRANSFER` and the floor carries it to the next station |
| A job sent again (`retry` above 0, same `message_id`) | Takes it once |
| `event_receipt` | Nothing: the mock keeps no outbox |

A carrier that fails or is refused leaves the line as `MANUAL_REMOVAL` or `REJECTED_ENTRY`, and one lost to a station fault leaves it too. The unit goes to automated reviewing, and the station the reviewer chooses is where the conveyor brings the plate next.

```mermaid
sequenceDiagram
  participant T as Mock station
  participant S as Site (plateIn, plateOut)
  participant C as Conveyor broker (site, mock floor only)
  Note over S: the unit parks its need for this station, unclaimed, naming its carrier
  C->>C: the need has waited CONVEYOR_MIN_AGE_SECONDS
  C->>T: sim/v1/site-1/conveyor/<process> {carrierId, needId, unitId}
  Note over T: the carrier is at the entry; the station's reader sees it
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

**The conveyor.** On the floor, a plate whose station need is parked and unclaimed is on the conveyor heading into that station. That is what lets a person send a plate anywhere: choosing the next station parks its need, and the conveyor carries the plate there. The mock plays it with the site's `conveyor` broker ([`src/brokers/conveyor/`](../src/brokers/conveyor/)), which runs only on a site with the mock floor. On a timer and on every change in `edging`, `mounting` and `inspecting`, it reads the unclaimed needs, oldest first, and once a need has waited `CONVEYOR_MIN_AGE_SECONDS` (30) it publishes the plate's arrival to that station's mock on `sim/v1/<site>/conveyor/<process>`. The station sends the scan itself, so on the wire the scan comes from the station, as it does from a real station's reader. The broker never claims the need: the scan does, through `plateIn`. A need still unclaimed on a later pass is sent again. [`floor.ts`](floor.ts) knows the stations' order, for the `destination_station_id` each exit names, and logs each move.

The share login comes from `SHARE_USER` and `SHARE_PASSWORD`, and `SHARE_HOSTS` maps the host a UNC path names to the address the mock reaches (`*:share` in compose, `*:127.0.0.1` on a deployed site).

## Trials

A floor trial programs what goes wrong ([Floor trials](../docs/trials.md)). The trial retains its program on `sim/v1/<site>/trials/<salesOrderId>`, and [`program.ts`](program.ts) follows every trial's program for all the machines. Each machine asks it, by the unit in front of it, whether a fault strikes and how fast to work:

| Machine | Knows the unit by | Counts its try by | Faults |
|---|---|---|---|
| Printer | `subtask_name` (`<job>~<unit>`) | The unit's prints | `print-paused`, `filament-out`, `print-failed` |
| Gantry | `product_id` of a pickup | The unit's pickups | `move-refused`, `empty-bed`, `wrong-tray`, `gantry-alarm` |
| Station | The conveyor's arrival (`unitId`, `attempt`) | The unit's print, and the plate's visits to the station | `scan-missed`, `recipe-unavailable`, `station-paused`, `station-fault`, `quality-fail`, `aborted` |

A unit no trial names runs clean. The decision is [`strikes()`](../src/trials/strikes.ts), so a seed replays a trial.

| Variable | Example | What it sets |
|---|---|---|
| `PRINT_SECONDS`, `GANTRY_SECONDS`, `STATION_SECONDS` | `120`, `2`, `3` | How long a print, a move and a station job take outside a trial's pace |
| `PRINTERS_PER_LINE` | `4` | How many printers each line holds; each serves its card on 9900 plus its number and its broker on 8800 plus its number |
| `CONVEYOR_MIN_AGE_SECONDS` (on the app) | `30` | How long a station need waits unclaimed before the conveyor brings its plate to the station |
| `STATION_CAPACITY` | `2` | Carriers each station works at once (1 by default) |

## Play one more machine

A machine provisioned from the dashboard needs a player. `--machine` names it and `--address` gives its serial number; the mock copies the first machine of the same process (`--process`, `print` by default):

```bash
docker compose run -d --no-deps machines npx tsx mock/main.ts --machine p1s-05 --address PRN-005
```

## Read more

- [Machines on the wire](../docs/machines.md): every topic, the commands sent by hand, and each lifecycle message by message.
- [`docs/machine-streams/`](../docs/machine-streams/): the recorded stream of each lifecycle, checked against these mocks by `tests/unit/docs/machine-streams.test.ts`.
- [Machines resolve rows too](https://hotmesh.io/blog/machines-resolve-rows-too) and [It's Alive: digital twins](https://hotmesh.io/blog/its-alive-introducing-digital-twins).
