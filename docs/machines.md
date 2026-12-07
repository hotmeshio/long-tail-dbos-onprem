# Machines on the wire

Every machine on the floor speaks MQTT. The site's fleet gateways listen on the broker, and each machine's twin turns what the gateway hears into the escalation the dashboard shows. The mock floor ([`mock/`](../mock/README.md)) plays each machine with the same messages a real one sends, so a floor with no hardware runs the whole story.

This page covers the topics, each machine's lifecycle message by message, the commands a person sends a machine by hand, how provisioning ties a machine to the program that plays it, and how to add a printer.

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

`line/v1/site-1/gantry/gantry-01/cmd` is a command to the gantry. The gantry and the stations speak the generic channels below. The printers speak Bambu's own messages on their own channels (see [A printer prints](#a-printer-prints)).

| Channel | Direction | Carries |
|---|---|---|
| `presence` | From the machine | Online with a session id at connect; offline at a clean stop or as the last will |
| `snapshot` | From the machine | The whole machine at one moment: mode, queued and running jobs, active alarms, cycle count |
| `cmd` | To the machine | One command with a `cmdId`, an `op` and its `args` |
| `cmd/reply` | From the machine | The answer to a command, by `cmdId`: `accepted`, `completed`, `refused` or `failed` |
| `job` | From the machine | One event per unit of a job: `queued`, `started`, `progress`, `arrived`, `withdrawn` |
| `alarm/<alarmId>` | From the machine | An alarm raised (`active: true`) and later cleared (`active: false`) |
| `report/<name>` | From the machine | A message the fleet's codec names, such as a station's scans |

Every message is one envelope: a version, an id, a time, the machine it concerns (`site`, `line`, `machine` for the serial number, `station` for the machine id) and a `body`.

## Recorded streams

`docs/machine-streams/` holds the full message stream of each lifecycle as JSON, one array entry per message in the order the broker carried it. Each entry gives the direction, the topic and the payload. Times, ids and checksums read `<time>`, `<uuid>` and `<sha256>`.

| File | Lifecycle |
|---|---|
| [`printer-print.json`](machine-streams/printer-print.json) | A printer is reachable, answers `pushall`, prints the file on its card and finishes |
| [`printer-filament-out.json`](machine-streams/printer-filament-out.json) | A printer runs out of filament partway, pauses, and finishes once resumed |
| [`printer-pause-stop.json`](machine-streams/printer-pause-stop.json) | A person pauses a running print, resumes it, then stops it |
| [`gantry-moves.json`](machine-streams/gantry-moves.json) | The gantry reports ready, swaps a printed plate for a blank one, then plates a bare bed |
| [`station-visit.json`](machine-streams/station-visit.json) | A station scans a plate in, works it and passes it on |

The files come from the mock machines themselves. `tests/unit/docs/machine-streams.test.ts` runs each mock against an in-memory broker and compares what it published with the file, so `npm test` keeps the files and the mocks in step. After a change to a mock, `npx vitest run tests/unit/docs -u` writes the new streams.

## A printer prints

A printer is a Bambu P1S in LAN Only mode with Developer Mode on. It hosts its own MQTT broker (`device/<serial>/request` and `device/<serial>/report`, port 8883, user `bblp`, its access code) and serves its SD card over implicit FTPS (port 990, the same login). The site's Mosquitto bridges the printer's two topics under `line/v1/site-1/printers/<serial>/` and adds `.../bridge` (1 or 0) for whether the printer is reachable. The messages are the ones Bambu's own software sends; the printers' codec ([`src/fleets/printers/bambu/`](../src/fleets/printers/bambu/)) is ported from [long-tail-mqtt-printer](https://github.com/hotmeshio/long-tail-mqtt-printer), whose sample reports come from a real P1S.

| # | Step | On the wire | The twin |
|---|---|---|---|
| 1 | The printer is reachable | `bridge` `1` (retained) | |
| 2 | The gateway takes the fleet | `request` `pushing.pushall`; `report` a full `push_status` (`msg: 0`) | `idling`, once a plate is set |
| 3 | The file goes onto the SD card | FTPS: `USER bblp`, `PASS`, `TYPE I`, `PBSZ 0`, `PROT P`, `PASV`, `STOR cache/<order>-<attempt>.gcode.3mf`, `226` | `stageOnPrinter`, after a broker binds an order |
| 4 | The print job is sent | `request` `print.project_file`: `sequence_id` is the print job's escalation id with `:dispatch`, `url` is `file:///sdcard/cache/<name>`, `subtask_name` is `<jobId>~<orderId>` | The print job (a handoff row) is parked; the twin watches the printer for that job |
| 5 | The printer acks | `report` `print` with the same `sequence_id`, `result: success` | |
| 6 | It names the job, heats and levels | `report` `push_status`: `subtask_name`, then `gcode_state: RUNNING` with `stg_cur` 2, 1, 7 | |
| 7 | It prints | `push_status` with `stg_cur: 0`, `mc_percent`, `layer_num`, `mc_remaining_time` | The percent shows on the print job |
| 8 | It finishes | `push_status` `gcode_state: FINISH`, `mc_percent: 100` | The print job resolves; `harvesting` opens; the order's need stays open until the plate is harvested |
| 9 | The file comes off the card | FTPS `DELE cache/<name>`, `250` | `clearFromPrinter`, after the harvest |

Between full reports a P1S sends only the fields that changed. The codec keeps one merged report per printer and reads each print's phase from it.

## A printer pauses with an error

A P1S that hits an error (`print_error`) pauses its print and waits:

| # | On the wire | The twin |
|---|---|---|
| 1 | `push_status` `gcode_state: PAUSE`, `print_error: 134184977` (`07FF-8011`, out of filament) | The print watch wakes on the alarm; `print-servicing` opens with the code, the order and `printAboard` |
| 2 | A person signs the printer back and says what happens to the print | |
| 3a | *Resume the print*: `request` `print.resume`, ack, `push_status` `RUNNING`, `print_error: 0` | The twin watches the same print again; it finishes on this printer |
| 3b | *The print cannot be saved*: `request` `print.stop`, ack, `push_status` `FAILED` | The order's printing need fails with the code, the file comes off the card, and the order prints again elsewhere |

A push that fails three times sends the printer to `print-servicing` with `code: push-failed`, and the order prints again elsewhere.

Every mock printer has a spool. `SPOOL_PRINTS` sets how many prints one spool lasts (8 on the mock floor; 0 is an endless spool), and the print after the last runs out at half way. `PRINTER_ALARMS=p1s-02:0300-8008@40` pauses one printer's next print at 40 percent with that `print_error`.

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
| 1 | `cmd` to the gantry | `op: swap-plate` with the printer, the plate serial and `reload: true` | `working` opens with the printer, the plate and the order id |
| 2 | `cmd/reply` | `accepted`, `preparing: true` | |
| 3 | `report/processing_event_occurred` | `event_code: PLATE_PICKED`, `event_sequence: 1`, the printer and the plate | |
| 4 | `report/processing_event_occurred` | `event_code: PLATE_ON_CONVEYOR`, `event_sequence: 2` | |
| 5 | `report/processing_event_occurred` | `event_code: BLANK_PLATE_PLACED`, `event_sequence: 3`, the printer and the new plate | |
| 6 | `cmd/reply` | `completed` with `data.plateSerial`, the blank plate now on the bed | The printer's `harvesting` need resolves as the gantry; the order's need in `printing` resolves as the printer with the harvested plate; the printer goes to `idling` on the blank one |
| 7 | `report/ready_for_work` | `ready: true` and `position`, the printer the gantry stopped over | The gantry is `waiting` |

A harvest is one visit: `swap-plate` lifts the printed plate onto the conveyor and sets a blank one on the same bed. `reload` is true unless the command says otherwise, and `reload: false` leaves the bed bare. A printer with a bare bed gets `load-plate`. The gantry reports each milestone of a move as it reaches it, numbered from 1 within the move, so the stream shows where the arm is between the two replies. A move sent while another runs is accepted with `queued` in its reason and starts when the arm is free.

The gantry publishes `report/ready_for_work` when it comes online and each time its last queued move ends. `comm-check` asks the same question on demand: the gantry replies at once with `data.ready` and `data.position`, also while a move runs.

A pickup that finds the bed empty ends `failed` with `code: no-part-on-bed`. The printer's `harvesting` need is posted again, and the gantry goes to `gantry-servicing` showing that code until a person signs it back. `GANTRY_EMPTY_BEDS=1` has the mock gantry find its next pickup empty, and `GANTRY_REFUSES=1` has it reject its next move, which also sends it to `gantry-servicing`.

## A station works a plate

The order parks its need for the station before the plate gets there. On the floor the plate rides the conveyor for about ten minutes; the mock takes `CONVEYOR_SECONDS`. The station's scan claims that parked need, and every report after it is kept on the need, so the need's items read as the whole visit.

| # | Message | Body | What the site does |
|---|---|---|---|
| 1 | `report/product_entry_scan` | The plate serial as `carrier_id`, `scan_status: READ`, with a `ref` | `plateIn` claims the order's parked need at that station by plate serial, for the stations fleet, and keeps the scan on it |
| 2 | `cmd` to the station | `op: process_job_create`, `status: ACCEPTED`, the order id, `respondingTo` the scan's `ref` | The answer is kept on the need too |
| 3 | `report/process_job_create_ack` | `result: ACCEPTED`, the `process_job_id` (`A-1042-edging`), `reason_code: null` | `plateNote` keeps it on the need |
| 4 | `report/process_start` | The plate, the job and the order | `plateNote` keeps it on the need |
| 5 | `report/process_end` | `execution_status: COMPLETED`, `outcome: PASS` or `FAIL`, a `fail_reason_code` on a fail | `plateOut` keeps it on the need; a `FAIL` resolves the need as failed |
| 6 | `report/product_exit` | `departure_reason: NORMAL_TRANSFER` | `plateOut` keeps it on the need and resolves the need as done; the order wakes and parks its next need |
| 7 | `cmd/event_receipt` to the station | `message_ids`, the envelope ids of the reports the site is done with | Sent for every report, batched per station |

A station can hold several plates at once (`STATION_CAPACITY` on the mock). Each plate is its own need, claimed at its own scan and resolved at its own exit, all under the stations fleet with `serialNumber` naming the station. A fatal station alarm ends every need the station holds as lost.

A plate with no open need at the station is answered `status: REJECTED` with `reason: no-open-need`. The station acknowledges with `result: REJECTED` and that `reason_code`, and the plate leaves with `departure_reason: MANUAL_REMOVAL`.

An order the reviewer sends to a station starts one step earlier. The site sends the station `op: product_entry_call` with the plate serial as `carrier_id`; the station replies `ACCEPTED`, brings the plate in, and the visit runs from step 1. The call is an escalation on the `stations` queue carrying the order id, so it shows in a search for the order.

`STATION_FAILS=inspect-01:A-1044` fails one order at one station, `STATION_PAUSES=mount-01:A-1043` holds one, and `STATION_FAULTS=edge-01:A-1045` faults the station while it holds the plate.

## Commands sent by hand

A machine's page on the dashboard opens on **Now**: what the machine is doing, the escalation its twin holds open, and anything else open on it. It is the page a line engineer or a maintenance technician keeps up while standing at one machine. The line runs itself, so the twins and the brokers send nearly every command. **Send a command** on that page is for the moments a person takes over: holding a print to look at it, ending one that has gone wrong, calling a plate into a station, moving a plate with the gantry during servicing.

A command sent by hand takes the same path as one a twin sends. It is an escalation on the fleet's queue, signed by the person who sent it. The gateway publishes it on the machine's `cmd` topic, the machine answers on `cmd/reply`, and the answer resolves the escalation, so the command and its outcome show in the machine's history and in a search for the order.

| Reply | Meaning |
|---|---|
| `accepted` | The machine took the command. With `preparing: true` the work is still under way and a final reply follows |
| `completed` | The work the command asked for is done; `data` carries what it produced |
| `refused` | The machine cannot do this now; `reason` says why |
| `failed` | The machine tried and could not finish |

Each fleet offers the commands its machines take, and the form for each one carries its fields, defaults and examples.

**Printers** take the Bambu P1S requests the line uses.

| Command | Args | The printer |
|---|---|---|
| `pause` | | `print.pause`: holds the running print |
| `resume` | | `print.resume`: carries on with a paused print |
| `cancel` | `jobId` | `print.stop`, only for the print it names: the print ends `FAILED` and the order prints again |
| `print-speed` | `level`: `silent`, `standard`, `sport` or `ludicrous` | `print.print_speed` with `param` 1 to 4 |
| `chamber-light` | `mode`: `on` or `off` | `system.ledctrl` for `chamber_light` |
| `snapshot` | | `pushing.pushall`: a full report |

**The gantry** takes three plate moves and a check.

| Command | Args | The gantry |
|---|---|---|
| `load-plate` | `printer` (its serial number), `position` | Sets a blank plate on the printer and replies with its `plateSerial` |
| `unload-plate` | `printer`, `position`, `plateSerial` | Lifts the plate off the printer onto the conveyor |
| `swap-plate` | `printer`, `position`, `plateSerial`, `reload` (true by default) | Lifts the plate off and sets a blank one in one visit, and replies with the new `plateSerial` |
| `comm-check` | | Replies at once with `ready` and its `position` |
| `snapshot` | | Publishes its `snapshot` |

**Stations** take the call for a plate and the job that answers a scan.

| Command | Args | The station |
|---|---|---|
| `product_entry_call` | `carrier_id` | Brings the plate in and scans it |
| `process_job_create` | `carrier_id`, `status`, `orderId`, `process_job_id`, `process_type`, `reason` | Starts work on the plate for that order, or sends the plate out when `status` is `REJECTED` |
| `snapshot` | | Publishes its `snapshot` |

### Where a fleet's commands are declared

```
src/fleets/
  index.ts              one codec per fleet of the site
  command-codec.ts      builds a codec from a list of commands
  printers/
    commands.ts         what a printer may be sent
    codec.ts
  gantry/
    commands.ts         what the gantry may be sent
    codec.ts
  stations/
    commands.ts         what a station may be sent
    codec.ts            also routes a station's reports to plateIn, plateNote and plateOut
src/types/fleet-commands.ts   the shape of a command
mock/machines/printer.ts, gantry.ts, station.ts   the machine's side of each command
docs/machine-streams/   the recorded stream of each lifecycle
```

A `commands.ts` file is the whole list for its family. Each entry names the `op`, says in a sentence what it does, and gives a JSON Schema property for each arg. The dashboard builds the command list and each form from these entries, and the gateway checks a command's args against them before it sends. A new command is one entry in `commands.ts` and one case in the mock.

## Add a printer

A fourth printer with the serial number `PRN-004`:

1. **Provision it.** On the dashboard, open Invoke and choose Provision Machine: fleet `printers`, machine id `p1s-04`, serial number `PRN-004`, position `4`. The printers' gateway takes the machine on, listening under `line/v1/site-1/printers/PRN-004/`, and the printer's twin starts.
2. **Reach it.** For a real printer, bridge its broker to the site's (`device/<serial>/` to `line/v1/site-1/printers/PRN-004/`, see [long-tail-mqtt-printer's bridge](https://github.com/hotmeshio/long-tail-mqtt-printer/blob/main/src/site/bridge.ts)) and give the site its FTPS host and access code in `BAMBU_HOSTS` and `BAMBU_ACCESS_CODES`. For a mock one, add its FTPS port to `BAMBU_FTPS_PORTS` and start it:

   ```bash
   docker compose run -d --no-deps machines npx tsx mock/main.ts --machine p1s-04 --address PRN-004
   ```

   `--machine` is the machine id and `--address` the serial number. The mock copies the timing and recipes of the first printer on the tutorial floor.

The twin posts a need in `plating`, the gantry sets a plate, and the printer joins the printers on offer.

Provisioning is safe to repeat. A machine whose twin is running keeps that twin, and a machine whose twin has ended gets a new one, so provisioning a stopped machine again puts it back on the floor. The site does this by itself when a twin's run ends in an error: it cancels the escalations that run left open and starts the next generation of the twin from the machine's definition.

`--process edging` plays a station the same way, copied from the first station of that process.
