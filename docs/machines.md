# Machines on the wire

Every machine on the floor speaks MQTT. The site's fleet gateways listen on the broker, and each machine's twin turns what the gateway hears into the escalation the dashboard shows. The mock floor (`mock/`) plays each machine with the same messages a real one sends, so a floor with no hardware runs the whole story.

This page covers the topics, each machine's lifecycle message by message, how provisioning ties a machine to the program that plays it, and how to add a printer.

## One machine, three parts

| Part | Where | What it does |
|---|---|---|
| Definition | `provisionMachine` workflow, the **Provision Machine** form | Adds the machine to its fleet with a machine id and a serial number, and creates the bot the machine acts as |
| Twin | `printerTwin`, `gantryTwin`, `stationTwin` | A DBOS workflow that keeps one escalation open for the state the machine is in |
| Player | A real machine, or `mock/main.ts` | Publishes the machine's messages on its topics and answers its commands |

The serial number joins the three. The definition's serial number is the machine's MQTT address, the twin stamps it on every escalation as `serialNumber`, and the player publishes under it.

## Topics

```
line/v1/<site>/<fleet>/<serial>/<channel>
```

`line/v1/site-1/printers/PRN-001/job` is a job event from printer `PRN-001`.

| Channel | Direction | Carries |
|---|---|---|
| `presence` | From the machine | Online with a session id at connect; offline at a clean stop or as the last will |
| `snapshot` | From the machine | The whole machine at one moment: mode, queued and running jobs, active alarms, cycle count |
| `cmd` | To the machine | One command with a `cmdId`, an `op` and its `args` |
| `cmd/reply` | From the machine | The answer to a command, by `cmdId`: `accepted`, `completed` or `rejected` |
| `job` | From the machine | One event per unit of a job: `queued`, `started`, `progress`, `arrived`, `withdrawn` |
| `alarm/<alarmId>` | From the machine | An alarm raised (`active: true`) and later cleared (`active: false`) |
| `report/<name>` | From the machine | A message the fleet's codec names, such as a station's scans |

Every message is one envelope: a version, an id, a time, the machine it concerns (`site`, `line`, `machine` for the serial number, `station` for the machine id) and a `body`.

## Recorded streams

`docs/machine-streams/` holds the full message stream of each lifecycle as JSON, one array entry per message in the order the broker carried it. Each entry gives the direction, the topic and the payload. Times, ids and checksums read `<time>`, `<uuid>` and `<sha256>`.

| File | Lifecycle |
|---|---|
| [`printer-print.json`](machine-streams/printer-print.json) | A printer comes online, prints one job and goes offline |
| [`printer-filament-out.json`](machine-streams/printer-filament-out.json) | A printer runs out of filament partway through a job |
| [`gantry-moves.json`](machine-streams/gantry-moves.json) | The gantry lifts a printed plate off a printer, then sets a blank one |
| [`station-visit.json`](machine-streams/station-visit.json) | A station scans a plate in, works it and passes it on |

The files come from the mock machines themselves. `tests/unit/docs/machine-streams.test.ts` runs each mock against an in-memory broker and compares what it published with the file, so `npm test` keeps the files and the mocks in step. After a change to a mock, `npx vitest run tests/unit/docs -u` writes the new streams.

## A printer prints

| # | Message | Body | The twin's escalation |
|---|---|---|---|
| 1 | `presence` | `online: true` | |
| 2 | `snapshot` | `mode: idle`, no jobs | `idling`, once a plate is set |
| 3 | `cmd` to the printer | `op: dispatch` with the job id, the order, the recipe and the frame file's URL and checksum | `printing` opens |
| 4 | `job` | `queued`, one per unit | |
| 5 | `cmd/reply` | `accepted` | |
| 6 | `job` | `started`, one per unit | |
| 7 | `snapshot` | `mode: running` | |
| 8 | `job` | `progress` at 25, 50 and 75 percent | The percent shows on `printing` |
| 9 | `job` | `arrived`, one per unit | `printing` resolves; the order's need in `printing` resolves as this printer |
| 10 | `snapshot` | `mode: idle`, cycle count up | `harvesting` opens with the order id and the plate serial |

The printer fetches the frame file from the URL in step 3 and checks it against the checksum before it starts.

## A printer runs out of filament

The stream matches a normal print through 50 percent, then:

| # | Message | Body | The twin's escalation |
|---|---|---|---|
| 1 | `alarm/filament-out` | `level: critical`, `active: true` | The alarm is kept on `printing` |
| 2 | `job` | `withdrawn` with `reason: filament-out`, one per unit | `printing` resolves as failed; the order's need comes back as a reprint, ahead of first prints |
| 3 | `snapshot` | `mode: idle`, the alarm listed | `print-servicing` opens with `code: filament-out` and the order id |
| 4 | `alarm/filament-out` | `active: false` after the spool is changed | |

A person signs the `print-servicing` escalation and says which plate the printer holds, and the printer goes back on offer.

Every mock printer has a spool. `SPOOL_PRINTS` sets how many prints one spool lasts (8 on the mock floor; 0 is an endless spool). Each printer starts one print further into its spool than the one before it, so the fleet runs out one printer at a time. `PRINTER_ALARMS=p1s-02:nozzle-clog@40` raises any other alarm once, on one printer, at a percent of its next print.

## A machine drops off the network

Every machine publishes a retained `presence` of `online` when it connects and leaves `offline` with the broker as its last will, so the broker announces a machine whose connection is lost.

| # | Message | Body | The twin's escalation |
|---|---|---|---|
| 1 | `presence` | `offline`, sent by the broker as the last will | `idling` ends and `offline` opens, holding the plate serial |
| 2 | `presence` | `online` with a new session id | `offline` ends and `idling` opens on the same plate |

An `offline` printer takes no orders, because the printing broker reads `idling` printers only. The gantry follows the same two steps between `waiting` and `offline`.

`MACHINE_OFFLINE_GRACE` sets how long a machine may stay offline, one hour by default, as a duration such as `90s`, `15m` or `4h`. A machine still offline at the end of it moves to `print-servicing` or `gantry-servicing` with `code: offline`, and a person signs it back. A print in progress is governed by its own print timeout, and a gantry move by its move timeout.

## The gantry moves a plate

| # | Message | Body | The twin's escalation |
|---|---|---|---|
| 1 | `cmd` to the gantry | `op: unload-plate` with the printer and the plate serial | `working` opens with the printer, the plate and the order id |
| 2 | `cmd/reply` | `accepted`, `preparing: true` | |
| 3 | `cmd/reply` | `completed` | The printer's `harvesting` need resolves as the gantry |
| 4 | `cmd` to the gantry | `op: load-plate` with the printer | |
| 5 | `cmd/reply` | `accepted`, `preparing: true` | |
| 6 | `cmd/reply` | `completed` with `data.plateSerial`, the blank plate now on the bed | The printer goes to `idling` on that plate; the gantry to `waiting` |

A harvest is an unload followed by a load at the same printer. A printer with a bare bed gets the load alone. `GANTRY_REFUSES=1` has the gantry reject its next move, which sends it to `gantry-servicing`.

## A station works a plate

| # | Message | Body | What the site does |
|---|---|---|---|
| 1 | `report/product_entry_scan` | The plate serial as `carrier_id`, with a `ref` | `plateIn` claims the order's need at that station by plate serial |
| 2 | `cmd` to the station | `op: process_job_create`, `status: ACCEPTED`, the order id | The station now knows which order the plate carries |
| 3 | `report/process_job_create_ack` | `ACCEPTED` | |
| 4 | `report/process_start` | The plate and the order | |
| 5 | `report/process_end` | `outcome: PASS` or `FAIL` with a reason code | `plateOut` resolves the need as the station; the order posts its next need |
| 6 | `report/product_exit` | The plate and the order | The plate rides on to the next station |

An order the reviewer sends to a station starts one step earlier. The site sends the station `op: product_entry_call` with the plate serial as `carrier_id`; the station replies `ACCEPTED`, brings the plate in, and the visit runs from step 1. The call is an escalation on the `stations` queue carrying the order id, so it shows in a search for the order.

`STATION_FAILS=inspect-01:A-1044` fails one order at one station, `STATION_PAUSES=mount-01:A-1043` holds one, and `STATION_FAULTS=edge-01:A-1045` faults the station while it holds the plate.

## Add a printer

A fourth printer with the serial number `PRN-004`:

1. **Provision it.** On the dashboard, open Invoke and choose Provision Machine: fleet `printers`, machine id `p1s-04`, serial number `PRN-004`, position `4`. The printers' gateway takes the machine on, listening under `line/v1/site-1/printers/PRN-004/`, and the printer's twin starts.
2. **Start its player.** For a real printer, point it at the site's MQTT broker under that serial number. For a mock one:

   ```bash
   docker compose run -d --no-deps machines npx tsx mock/main.ts --machine p1s-04 --address PRN-004
   ```

   `--machine` is the machine id and `--address` the serial number. The mock copies the timing and recipes of the first printer on the tutorial floor.

The twin posts a need in `plating`, the gantry sets a plate, and the printer joins the printers on offer.

Provisioning is safe to repeat. A machine whose twin is running keeps that twin, and a machine whose twin has ended gets a new one, so provisioning a stopped machine again puts it back on the floor. The site does this by itself when a twin's run ends in an error: it cancels the escalations that run left open and starts the next generation of the twin from the machine's definition.

`--process edging` plays a station the same way, copied from the first station of that process.
