# The mock floor

The site speaks to machines over MQTT. The mock floor is the other side of that wire: a program that plays every machine of the tutorial floor with the messages a real one sends, so one laptop runs the whole line. A mock and a real machine look the same to the site: swap a mock for real hardware under the same serial number and the site carries on as before.

```
mock/
  main.ts              plays the tutorial floor, or one machine with --machine
  floor.ts             the conveyor the stations share
  machines/
    machine.ts         what every machine does on the wire
    printer.ts         a Bambu P1S
    gantry.ts          the plate gantry over the printer row
    station.ts         a conveyor station: edging, mounting, inspecting
```

`docker compose up` starts it as the `machines` service (`npx tsx mock/main.ts`). A deployed site set to run the mock floor runs it from the same image as the app.

## The wire every machine shares

Every machine publishes and subscribes under one topic shape, MQTT v5, QoS 1:

```
line/v1/{site}/{fleet}/{serialNumber}/{channel}
```

| Channel | Direction | Rule in [`machine.ts`](machines/machine.ts) |
|---|---|---|
| `presence` | machine to site, retained | Online at connect with a session id; offline at a clean stop, or by the broker's last will when the link drops. Repeated every 30 seconds |
| `snapshot` | machine to site, retained | The whole machine in one message (mode, open jobs, active alarms, cycles), after each change and every 60 seconds |
| `cmd` | site to machine | One command: `cmdId`, `op`, `args`. Commands run one at a time, in order |
| `cmd/reply` | machine to site | One answer per `cmdId`: `accepted`, `completed`, `refused` or `failed`. A repeated `cmdId` gets the first answer again and runs once. A command past its `expiresAt` is refused |
| `job` | machine to site | The life of one job: `queued`, `started`, `progress`, `arrived`, `withdrawn` |
| `alarm/{alarmId}` | machine to site, retained | An alarm raised, then cleared under the same id |
| `report/{name}` | machine to site | A message of the machine's own vocabulary |

Every message rides in an envelope signed with the machine's identity (site, fleet, machine, serial number).

## Printer

[`printer.ts`](machines/printer.ts) plays a P1S. It keeps every rule a printer keeps on the wire, and stands in time for the print itself.

| It hears | It does |
|---|---|
| `dispatch` with a job, its units and an artifact `{ url, sha256 }` | Fetches the file from the site's asset server and checks its hash, then answers `accepted` and publishes `job queued`. A bad file answers `failed`; a missing field answers `refused` |
| `pause`, `resume` | Holds the running print under the warning `print-paused`, then carries on |
| `stop` | Withdraws the running job under the warning `print-stopped` |
| `print-speed`, `chamber-light` | Sets the speed or the light and answers with the new value |
| `cancel`, `snapshot` | Withdraws an open job; publishes its snapshot |

A print runs `PRINT_SECONDS`, reporting `progress` at 25, 50 and 75 percent, then `arrived`. Each printer's spool lasts `SPOOL_PRINTS` prints; the print after the last one stops at half way with the alarm `filament-out`, the job is withdrawn, and the spool is reloaded a cycle later. The printers start one print apart into their spools, so they run out one at a time.

```mermaid
sequenceDiagram
  participant S as Site (printerTwin via gateway)
  participant P as Mock printer
  participant A as Asset server
  S->>P: cmd dispatch {jobId, units, artifact}
  P->>A: GET frame file
  P->>P: check sha256
  P-->>S: job queued
  P-->>S: cmd/reply accepted
  P-->>S: job started
  P-->>S: job progress 25, 50, 75
  P-->>S: job arrived
  P-->>S: snapshot (retained)
```

## Gantry

[`gantry.ts`](machines/gantry.ts) moves plates. Its commands are the plate moves.

| It hears | It does |
|---|---|
| `swap-plate` `{ printer, plateSerial, reload }` | Lifts the printed plate onto the conveyor and sets a blank one in one visit |
| `unload-plate` `{ printer, plateSerial }` | Lifts the plate onto the conveyor |
| `load-plate` `{ printer }` | Sets a blank plate and names its new serial |
| `comm-check` | Answers at once with `ready` and the printer it last stopped over |

A move answers twice under one `cmdId`: `accepted` with `preparing: true` at once, then `completed` (naming the new plate) when the plate is down. Between them it reports each milestone on `report/processing_event_occurred`: `PLATE_PICKED`, `PLATE_ON_CONVEYOR`, `BLANK_PLATE_PLACED`. A move asked for while another runs waits behind it, and the gantry reports `report/ready_for_work` whenever it is free. A lifted plate enters the conveyor at the first station.

```mermaid
sequenceDiagram
  participant S as Site (gantryTwin via gateway)
  participant G as Mock gantry
  S->>G: cmd swap-plate {printer, plateSerial, reload}
  G-->>S: cmd/reply accepted, preparing
  G-->>S: report PLATE_PICKED
  G-->>S: report PLATE_ON_CONVEYOR
  G-->>S: report BLANK_PLATE_PLACED
  G-->>S: cmd/reply completed {plateSerial: new blank}
  G-->>S: report ready_for_work
  Note over G: the plate rides CONVEYOR_SECONDS to the first station
```

## Stations

[`station.ts`](machines/station.ts) plays a station that asks before it works.

| It hears | It does |
|---|---|
| A plate arriving on the conveyor | Publishes `report/product_entry_scan` with a `ref` and the plate's serial, and waits for the answer |
| `process_job_create` (`respondingTo` the scan's `ref`) | `ACCEPTED`: acknowledges, starts, works for `STATION_SECONDS`, reports the end with `PASS`, and passes the plate on. `REJECTED`: acknowledges the rejection and takes the plate off the conveyor. Up to `STATION_CAPACITY` plates are worked at once |
| `product_entry_call` `{ carrier_id }` | Sets the named plate down at its entry, where it is scanned like any other |

A plate that fails or faults stays at the station and is scanned again.

```mermaid
sequenceDiagram
  participant T as Mock station
  participant S as Site (plateIn, plateNote, plateOut)
  Note over S: the order's need for this station is already parked
  Note over T: the plate arrives after CONVEYOR_SECONDS
  T-->>S: report product_entry_scan {ref, carrier_id}
  Note over S: the scan claims the parked need
  S->>T: cmd process_job_create {respondingTo: ref, ACCEPTED, orderId}
  T-->>S: report process_job_create_ack
  T-->>S: report process_start
  T-->>S: report process_end {outcome: PASS}
  T-->>S: report product_exit
  Note over S: the exit resolves the need; the order parks the next one
  S->>T: cmd/event_receipt {message_ids}
```

The conveyor ([`floor.ts`](floor.ts)) is no machine: it is the time a plate takes to ride from the gantry to `edging`, then `mounting`, then `inspecting`, then off the line. Each ride takes `CONVEYOR_SECONDS`.

## Mischief

Each of these makes one thing go wrong once, so every exception path of the site can be watched on a laptop. Set them in `.env` or on the `machines` service.

| Variable | Example | What happens |
|---|---|---|
| `PRINT_SECONDS`, `GANTRY_SECONDS`, `STATION_SECONDS` | `5`, `2`, `3` | How long a print, a move and a station job take |
| `CONVEYOR_SECONDS` | `6` | How long a plate rides between machines; the floor takes about ten minutes |
| `STATION_CAPACITY` | `2` | Plates each station works at once (1 by default) |
| `SPOOL_PRINTS` | `8` | Prints per spool before `filament-out`; `0` is an endless spool |
| `PRINTER_ALARMS` | `p1s-02:nozzle-clog@40` | That printer stops its first print at 40 percent with that alarm |
| `GANTRY_REFUSES` | `1` | The gantry refuses that many moves before it takes one |
| `GANTRY_EMPTY_BEDS` | `1` | That many pickups fail with `no-part-on-bed` |
| `STATION_FAILS` | `inspect-01:A-1044` | That station fails that order's plate once |
| `STATION_PAUSES` | `mount-01:A-1043` | That station pauses on that order once, under a warning, then finishes |
| `STATION_FAULTS` | `edge-01:A-1045` | That station faults mid-job on that order once, with a critical alarm |

[`main.ts`](main.ts) parses each one and fails at start on a malformed entry.

## Play one more machine

A machine provisioned from the dashboard needs a player. `--machine` names it and `--address` gives its serial number; the mock copies the first machine of the same process (`--process`, `print` by default):

```bash
docker compose run -d --no-deps machines npx tsx mock/main.ts --machine p1s-04 --address PRN-004
```

## Read more

- [Machines on the wire](../docs/machines.md): every topic, the commands sent by hand, and each lifecycle message by message.
- [`docs/machine-streams/`](../docs/machine-streams/): the recorded stream of each lifecycle, checked against these mocks by `tests/unit/docs/machine-streams.test.ts`.
- [Machines resolve rows too](https://hotmesh.io/blog/machines-resolve-rows-too) and [It's Alive: digital twins](https://hotmesh.io/blog/its-alive-introducing-digital-twins).
