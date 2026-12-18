# Machines on the wire

Every machine on the floor speaks MQTT 3.1.1 to the site's broker, a NATS server with its MQTT listener on port 1883. Commands and events travel at QoS 1, and the broker keeps each session, its queued messages and the retained topics in JetStream. The site's fleet gateways listen on the broker, and each machine's twin turns what the gateway hears into the escalation the dashboard shows. The mock floor ([`mock/`](../mock/README.md)) plays each machine with the same messages a real one sends, so a floor with no hardware runs the whole story.

This page covers the topics, each machine's lifecycle message by message, the commands a person sends a machine by hand, how provisioning ties a machine to the program that plays it, and how to add a printer.

## One machine, three parts

| Part | Where | What it does |
|---|---|---|
| Definition | `provisionMachine` workflow, the **Provision Machine** form | Adds the machine to its fleet with a machine id and a serial number, and creates the bot the machine acts as |
| Twin | `printerTwin`, `gantryTwin`, `stationTwin` | A DBOS workflow that keeps one escalation open for the state the machine is in |
| Player | A real machine, or `mock/main.ts` | Publishes the machine's messages on its topics and answers its commands |

The serial number joins the three. The definition's serial number is the machine's MQTT address, the twin stamps it on every escalation as `serialNumber`, and the player publishes under it.

## Topics

The gantry and the stations speak the line spec under its root, `MACHINE_TOPIC_ROOT` (`hike/v1` in compose). The topic's line level is the production line the machine works on, so every machine on `line-01` shares it, and the client id is `{site}-{line}-{machine uuid}`. The printers the site bridges keep the site's own layout under `PRINTER_TOPIC_ROOT` (`line/v1`):

| Fleet | Topic | Messages |
|---|---|---|
| `gantry` | `hike/v1/site-1/line-01/{host-eqp,eqp-host}/<machine uuid>/{commands,events,telemetry}` | The line spec, one action at a time (see [The gantry moves a plate](#the-gantry-moves-a-plate)) |
| `printer` | `line/v1/site-1/printer/<serial>/{request,report,bridge}` | Bambu's own messages, bridged from each printer (see [A printer prints](#a-printer-prints)) |
| `coverer`, `trimmer` | `hike/v1/site-1/line-01/{host-eqp,eqp-host}/<machine uuid>/{commands,events,telemetry}` | The line spec, one fleet per kind of station (see [A station works a carrier](#a-station-works-a-carrier)) |

Each fleet's gateway hears every line and keeps only its own machines, each on its own line.


## Recorded streams

`docs/machine-streams/` holds the full message stream of each lifecycle as JSON, one array entry per message in the order the broker carried it. Each entry gives the direction, the topic and the payload. Times, ids and checksums read `<time>`, `<local time>`, `<uuid>` and `<sha256>`.

| File | Lifecycle |
|---|---|
| [`printer-print.json`](machine-streams/printer-print.json) | A printer is reachable, answers `pushall`, prints the file on its card and finishes |
| [`printer-filament-out.json`](machine-streams/printer-filament-out.json) | A printer runs out of filament partway, pauses, and finishes once resumed |
| [`printer-pause-stop.json`](machine-streams/printer-pause-stop.json) | A person pauses a running print, resumes it, then stops it |
| [`gantry-moves.json`](machine-streams/gantry-moves.json) | The gantry unloads a printed plate and seats a blank one in one visit, then loads a bare bed |
| [`station-visit.json`](machine-streams/station-visit.json) | A station scans a carrier in, reads its files from the share, works it and passes it on, with a receipt for each event |

The printer streams end while the connector is still running. On a live site, a connector that stops publishes `0` on each printer's `.../bridge` as it goes, so the printers read down until a connector runs again. A connector that loses the lead to another node leaves `.../bridge` as it was, and the next leader carries on.

The files come from the mock machines themselves. `tests/unit/docs/machine-streams.test.ts` runs each mock against an in-memory broker and compares what it published with the file, so `npm test` keeps the files and the mocks in step. After a change to a mock, `npx vitest run tests/unit/docs -u` writes the new streams.

## A printer prints

A printer is a Bambu P1S in LAN Only mode with Developer Mode on. It hosts its own MQTT broker (MQTT 3.1.1 over TLS, `device/<serial>/request` and `device/<serial>/report`, port 8883, user `bblp`, its access code) and serves its SD card over implicit FTPS (port 990, the same login). Both serve a certificate issued to the printer's serial and signed by Bambu's CA. NATS, the site's broker, does not dial out, so the site ships a connector ([`connector.ts`](../src/fleets/printer/bambu/connector.ts)). The printer fleet's codec declares each printer as a bridged device, and the fleet's gateway leader carries the printer's two topics to the site's broker under `line/v1/site-1/printer/<serial>/` and keeps `.../bridge` (1 or 0) for whether the printer answers. It logs in with `BAMBU_HOSTS`, `BAMBU_MQTT_PORTS` (8883 by default) and `BAMBU_ACCESS_CODES`; with `BAMBU_CA_FILE` it checks the printer's certificate against Bambu's CA, by chain alone, since the certificate names the serial and not the address. When the leader moves to another node, the printers' sessions move with it. Each mock printer hosts its own broker the same way, over TLS with a certificate issued to its serial by a mock CA ([`printer-tls.ts`](../mock/machines/printer-tls.ts)), so every trial crosses the connector. The messages are the ones Bambu's own software sends; the printers' codec ([`src/fleets/printer/bambu/`](../src/fleets/printer/bambu/)) is ported from [long-tail-mqtt-printer](https://github.com/hotmeshio/long-tail-mqtt-printer), whose sample reports come from a real P1S.

Each time a printer comes back to `idling`, the site logs its readiness on the line as the machine contract asks (CR-16): one `ready_for_work` on `hike/v1/site-1/line-01/eqp-host/<printer UUID>/events` with `publisher_id: longtail`, `station_id` its `printer_location` and `carrier_id: null`. It schedules nothing, and nothing receipts it.

| # | Step | On the wire | The twin |
|---|---|---|---|
| 1 | The connector reaches the printer's broker | `bridge` `1` (retained); `request` `pushing.pushall`, answered by a full `push_status` | |
| 2 | The gateway takes the fleet | `request` `pushing.pushall`; `report` a full `push_status` (`msg: 0`) | `idling`, once a plate is set |
| 3 | The file goes onto the SD card | FTPS: `USER bblp`, `PASS`, `TYPE I`, `PBSZ 0`, `PROT P`, `PASV`, `STOR cache/<unit>-<attempt>.gcode.3mf`, `226` | `stageOnPrinter`, after the printing broker binds a unit |
| 4 | The print job is sent | `request` `print.project_file`: `sequence_id` is the print job's escalation id with `:dispatch`, `url` is `file:///sdcard/cache/<name>`, `subtask_name` is `<jobId>~<unitId>` | The print job (a handoff row) is parked; the twin watches the printer for that job |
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
| 1 | `push_status` `gcode_state: PAUSE`, `print_error: 134184977` (`07FF-8011`, out of filament) | The print watch wakes on the alarm; `print-servicing` opens with the code, the unit and `printAboard` |
| 2 | A person signs the printer back and says what happens to the print | |
| 3a | *Resume the print*: `request` `print.resume`, ack, `push_status` `RUNNING`, `print_error: 0` | The twin watches the same print again; it finishes on this printer |
| 3b | *The print cannot be saved*: `request` `print.stop`, ack, `push_status` `print_error: 50348044` (`0300-400C`, cancelled), then `gcode_state: FAILED`, `print_error: 0` | The unit's printing need fails with the code, the file comes off the card, and the unit goes to automated reviewing |

A push that fails three times sends the printer to `print-servicing` with `code: push-failed`, and the unit goes to automated reviewing.

## A person steps in on the gantry or a station

The gantry's waiting row carries a form like the printer's. **Send to servicing** with a reason from `gantry/service-reasons` (jammed, plate misaligned, gripper fault, other), a detail for other, and a note takes the gantry off the floor: `gantry-servicing` opens with `sent-to-servicing:<reason>` and the person's words prefilled. Printers wait for the gantry until a person signs it back.

A station's watch row carries help: what the twin watches in that state and what closes the row (an alarm, the station going offline or coming back, or the hourly report). The station's work happens on its own queue; its watch keeps alarms as items, and presence only when it changes.

## A person steps in on a printer

The twin embeds a printer form on its row in each state it waits in (`printing`, `idling`, `plating`), in the row's envelope. Its reasons and defects are lookups ([`src/knowledge/machines.ts`](../src/knowledge/machines.ts)) that the twin pins at each generation, and each row carries refs to them. The gateway leaves printer watch rows unclaimed, so anyone on the role can claim one and answer:

| Field | Shown | What it says |
|---|---|---|
| `action` | always | `send-home`, or while printing also `pause` |
| `reason` | once an action is chosen | From `printer/service-reasons`: spaghetti, first layer, warping, layer shift, nozzle clog, wrong filament, other |
| `reasonDetail` | when the reason is other | What the person saw |
| `defects` | once an action is chosen | Pills from `printer/defects`: stringing, blobs, gaps, rough top, elephant foot |
| `layer` | while printing | The layer they stopped at |
| `note` | always | Anything else |

| State | Action | On the wire | The twin |
|---|---|---|---|
| `printing` | Send home | `request` `print.stop` for the print job | The unit's printing need fails with `sent-home:<reason>`, so the unit goes to automated reviewing with that reason; the file comes off the card; `print-servicing` opens with the code and the person's words prefilled |
| `printing` | Pause for inspection | `request` `print.pause` | `print-servicing` opens with `paused:<reason>` and `printAboard`; it resumes the print or gives it up, as for an error |
| `idling` | Send home | none | The printer leaves the pool; `print-servicing` opens with `sent-home:<reason>` |
| `plating` | Send home | none | The plate wait ends; `print-servicing` opens with `sent-home:<reason>` |

A broker's bind carries no `action`, so it still binds an idle printer to an order.

On the mock floor, a [floor trial](trials.md) has a printer pause with `0300-8008`, run out of filament with `07FF-8011`, or fail its print, for the units the trial names.

## A machine's settings

A machine's settings are its line, its cell, and what its fleet keeps about it: a printer's position, filament and nozzle; the gantry's plate type. They are declared once, in [`src/config/machine-settings.ts`](../src/config/machine-settings.ts), and both Provision Machine and every servicing form offer them. Add a setting there and both forms ask for it.

The machine registry holds them. Each fleet names the tags its rows carry (`facets`), so every row for a machine carries its line, cell and settings as they are now, and the brokers read them there: the prioritizing broker reserves idle printers by line, model, filament and nozzle, and each line's gantry serves the printers on its own line. No two printers on a line share a position, and a line has one gantry (`unique`).

### Move a printer, or change what is loaded

Settings change when a machine is signed back from servicing:

1. **Send it home.** On the printer's state row, **Step in** with **Send home** and a reason. `print-servicing` opens.
2. **Sign it back.** The servicing form fills in its settings as they stand. Change what changed: a new line, position and cell for a move, or the filament and nozzle now fitted. Say which plate is on its bed.
3. **It carries on with them.** The twin writes the changed settings to the registry, then asks for a plate or idles. Its next rows carry the new line and settings, so its new line's gantry and orders take it. Earlier rows keep the line they ended on.

A change the fleet refuses, such as a position another printer holds on that line, comes back as a new servicing row with the reason and the person's answers kept, and they choose again. A printer moved to another line gives up a paused print, and the unit prints again on its own line. The gantry and the stations sign back the same way with their own settings ([`src/workflows/twins/sign-back.ts`](../src/workflows/twins/sign-back.ts)).

A machine moves to another fleet by removing it and provisioning it on the other.

## A machine drops off the network

Every machine publishes a retained `presence` of `online` when it connects and leaves `offline` with the broker as its last will, so the broker announces a machine whose connection is lost.

| # | Message | Body | The twin's escalation |
|---|---|---|---|
| 1 | `presence` | `offline`, sent by the broker as the last will | `idling` ends and `offline` opens, holding the plate's carrier id |
| 2 | `presence` | `online` with a new session id | `offline` ends and `idling` opens on the same plate |

An `offline` printer takes no orders, because the printing broker reads `idling` printers only. The gantry follows the same two steps between `waiting` and `offline`.

`MACHINE_OFFLINE_GRACE` sets how long a machine may stay offline, one hour by default, as a duration such as `90s`, `15m` or `4h`. A machine still offline at the end of it moves to `print-servicing` or `gantry-servicing` with `code: offline`, and a person signs it back. A print in progress is governed by its own print timeout, and a gantry move by its move timeout.

## The gantry moves a plate

The gantry (the print orchestrator) speaks Message Definitions v0.3.0. The site keeps the whole schedule: the gantry broker picks the printer, and the gantry's twin sends one action and waits for the report that closes it before the next. Each action is a handoff to the gantry, and its job id is the action's `action_id`, a UUID every report of the action echoes, so a report finds its action after any restart. `product_placed`, `request_gantry_state`, `restore_gantry_state` and `gantry_state` are our placeholders until the final definitions; their names and fields may change.

| # | Message | Body | On the site |
|---|---|---|---|
| 1 | `connection_status`, then `gantry_state` | BIRTH, with a Last Will registered at connect; a heartbeat every 60 seconds. After every BIRTH the gantry says what it holds | The gantry is online; the site reconciles its record of the nest |
| 2 | `schedule_gantry` to the gantry | `action_id`, `process_job_id` (the finished print), `printer_id` (the printer's UUID), `printer_location` (`line-01-P01`), `printer_row`, `printer_column` and `printer_side` (where the gantry goes, as it keeps no map of printers), `action_type: unload`, `allow_swap: true`, `plate_type`, `carrier_id`: the plate expected on the bed | The action's handoff is sent; the twin's `working` row watches it |
| 3 | `schedule_gantry_ack` | `ACCEPTED`, or `REJECTED` with `reason_code`; it echoes `action_id`, `printer_id`, `printer_location` and `carrier_id`, and `responding_to_uuid` is the request's `message_id` | The handoff is claimed, or refused |
| 4 | `product_unload` | `action_type: swap`, `carrier_id`: the printed plate taken off into the nest | The handoff resolves; the plate joins the site's record of the nest (`gantry-nests`) |
| 5 | `product_placed` | `action_type: swap`, `carrier_id`: the blank seated and read, `unloaded_carrier_id`: the plate taken off, `scan_status`, `result` (`PASS` or `FAIL`), `reason_code` | Closes the action, and the gantry is free for the next. The harvest is not done: the printer's `harvesting` need stays open, held by the gantry with the plates it read, and the printer stays in `harvesting` |
| 6 | `product_exit`, later | `NORMAL_TRANSFER`, `destination_station_id`, the printed plate, its `process_job_id` and its unit, when the nest is released | The harvest is done: the plate leaves the record of the nest, the printer's `harvesting` need resolves as the gantry, the printer goes to `idling` on the blank, and the unit's `printing` need resolves with the plate taken off, so its first station's need is parked |
| 7 | `event_receipt` to the gantry | One per `product_unload`, `product_placed`, `product_exit` and refill report, sent once each is saved | |

**The nest.** The gantry carries plates in a small nest: six slots, refilled to five blanks, so one slot is always free for the plate a swap takes off. Printed plates stay in the nest while the gantry works on, and leave together when it is full or has been idle a while: a `product_exit` for each, oldest first, then a refill (`gantry_auto_start`, `gantry_auto_complete`). Five harvests in a row swap; the sixth finds no blank, so its `product_unload` comes back with `action_type: unload`, the bed is left bare and that printer asks for a `load`. A refill finishes before the next action runs. `product_exit` names no action: the site finds the action by its finished print, so the gateway lets the plate go. A harvest ends at its plate's exit, so the printer reads `harvesting` and the unit stays in `printing` the whole time the plate is in the nest; the unit's next station need is parked only once the plate is on the outfeed.

A printer with a bare bed gets `action_type: load` with `carrier_id: null`: the gantry takes a blank from its nest, and `product_placed` (`action_type: load`) ends the action. The site seats blanks ahead of work, so a load's `process_job_id` names the plating need rather than an assigned print. A repeated `schedule_gantry` gets its stored acknowledgement again and nothing moves twice.

**Its state.** The site asks the gantry what it holds with `request_gantry_state`, as a command row the twin parks when it starts and whenever the gantry comes back online. The gantry answers with `gantry_state` naming the request:

| Field | What it says |
|---|---|
| `state_known` | False when the gantry came back without its memory of the nest |
| `mode` | `IDLE`, `WORKING`, `RELEASING` or `REFILLING` |
| `current_action` | `action_id`, `action_type`, `printer_location` and `stage` of the action under way |
| `queued_actions` | The `action_id`s it has taken and not started |
| `gripper_carrier_id` | A plate it still grips, such as one it held when it jammed |
| `nest_capacity`, `nest` | Each slot: `slot`, `content` (`PRINTED`, `BLANK` or `EMPTY`), `carrier_id`, and for a printed plate its `action_id`, `process_job_id`, `product_id` and `unloaded_at` |
| `magazine_blanks` | Blanks left in the magazine, when it counts them |

The gantry is the truth for what is physically in its nest: its word replaces the site's record, plates the record held that it no longer has are taken as gone, and plates the record never had are logged. A gantry that says `state_known: false` is sent `restore_gantry_state` with the plates the site recorded, oldest first, and answers with `gantry_state`, so each later `product_exit` names its unit. An action the twin's watch heard nothing of is settled by the gantry's word: its plate in the nest means the unload is done (the bed is taken as bare, so the printer asks for a load); an action still queued is watched once more; one the gantry never took is lost (`gantry-action-lost`), the printer asks again, and the gantry goes back to `waiting`.

Where v0.3.0 leaves a gap, the site holds these positions:

- **Duplicates by `message_id` alone.** A resend keeps its `message_id` and counts itself in `retry`; deduplicating on `message_id + retry` (CR-07) would read a resend as new and could repeat a move.
- **An alarm names its action.** A gantry alarm that stops an action carries its `action_id` (and the plate it held, if any), so the failure ties to the action. `GANTRY-NO-PART` reads as `no-part-on-bed`.
- **One report closes an action.** `product_placed` closes a swap or a load and names both plates, so it stands alone if the unload before it is missed; an unload with no blank closes at its `product_unload`.
- **The plate read is the truth.** A plate taken off that differs from the one expected is recorded as `carrier-mismatch`, and the unit carries on with the plate read.

| What happens | On the site |
|---|---|
| The gantry reads a different plate than the site expected | The plate it read is the truth: the unit's `printing` need resolves with it and keeps `expectedCarrierId`, the stations admit the unit by the plate they scan, and the handoff records `carrier-mismatch` |
| No part on the plate (`alarm_occurred` `GANTRY-NO-PART` with the action's `action_id`; nothing moves) | The printer's fault: it printed on the plate's underside or not at all. The unit's `printing` need fails with `no-part-on-bed` and the unit goes to automated reviewing; the printer goes to `print-servicing`, and the gantry goes back to `waiting` |
| The gantry rejects the action | Nothing moved. The handoff is refused, the need is posted again, and the gantry goes to `gantry-servicing` with the reason code, so the same action waits for a person |
| The gantry jams (`alarm_occurred` `GANTRY-JAM` with the action's `action_id`) | The action fails and the gantry goes to `gantry-servicing`. When the alarm names a plate it held, the bed is bare: the unit's `printing` need is lost, so the unit goes to automated reviewing, and the printer asks for a blank in `plating`. With no plate held, the need is posted again |
| A warning about the action (`alarm_occurred` `WARNING` or `INFO` with the action's `action_id`, such as a printer that is not in its cubby) | The gantry did not stop and carries on. The action fails with the alarm's code; on a harvest the print is given up and the unit goes to automated reviewing. The printer goes to `print-servicing` rather than asking the gantry again, and the gantry goes back to `waiting`. A warning that names no action is recorded only |

On the mock floor, a [floor trial](trials.md) has the gantry misread a pickup, find no part on the plate, reject the action, jam under a `CRITICAL` alarm, or restart with plates in its nest. The `nest` trial runs six harvests at once through a full nest.

## The line's route

The stations a printed unit meets, in order, are the line's route: `covering`, then `trimming`, then final inspection. The route is a versioned knowledge entry, `line/route`, declared in [`knowledge/line.ts`](../src/knowledge/line.ts) and published at startup. An unchanged route keeps its edition; a new order of stations makes a new one.

| Field | Holds |
|---|---|
| `stations` | The stations in the order a unit meets them |
| `steps` | The reviewer's choices: print again, each station, final inspection |
| `returns` | The packer's suggestions: print again, or each station |

Each unit's `orderPipeline` reads the route once and pins its edition, so a unit already on the floor keeps the route it started on. Its reviewer and packaging rows carry the edition as a lookup (`envelope.lookups`, `as: route`), and their forms list their choices from `lookup.route.steps` and `lookup.route.returns`. With `enforce_schema` on, a choice outside the pinned route is refused.

## A station works a carrier

The two stations, covering then trimming, each in its own fleet (`coverer`, `trimmer`), speak the line spec: the message definitions the line's stations implement. Topics, envelopes, field names and values follow it exactly; only names that identify a party are generic here. It follows Message Definitions v0.3.0. Every message carries the full envelope (`message_name`, `schema_version` `1.2`, `message_id`, `ts`, `local_ts`, `local_timezone`, `site_id`, `line_id`, `machine_id`, `publisher_id`, `responding_to_uuid`, `payload`, `metadata`, `user_data`), a machine adds `station_id`, `operator_id`, `shift_id` and `recipe_id`, and every message but a receipt counts its resends in `retry` (0 first, the same `message_id` on every attempt). Every event carries `carrier_id`, null when it concerns no carrier. The topic names each station by its UUID (`machine_id`); `station_id` is `cover-01` or `trim-01`. A job's `process_type` is the spec's: `lamination` for covering, `trimming` for trimming.

| Channel | Topic | Carries |
|---|---|---|
| `commands` | `hike/v1/site-1/<line>/host-eqp/<uuid>/commands` | The site to a station: `process_job_create`, `event_receipt` |
| `events` | `hike/v1/site-1/<line>/eqp-host/<uuid>/events` | A station's events: the scan, the ack, start, end, exit and alarms |
| `telemetry` | `hike/v1/site-1/<line>/eqp-host/<uuid>/telemetry` | `connection_status`, retained: BIRTH, a HEARTBEAT every 60 s, GRACEFUL_SHUTDOWN, and the Last Will (LWT) |

The unit parks its need for the station before the carrier gets there: an unclaimed need names its carrier and means that carrier is on the conveyor heading into the station. The station starts its visit: its reader scans the carrier at the entry and the station sends `product_entry_scan`. That scan claims the parked need for the station's fleet account, and every message after it is kept on the need, so the need's items read as the whole visit. On the mock floor, the site's `conveyor` broker tells the station's mock when the carrier reaches its entry, once the need has waited `CONVEYOR_MIN_AGE_SECONDS` (30), and the mock station sends the scan ([The mock floor](../mock/README.md#stations)).

| # | Message | Direction | Fields that matter | What the site does |
|---|---|---|---|---|
| 1 | `product_entry_scan` | events | `carrier_id`, `scan_data`, `scan_status: READ` | `plateIn` claims the parked need at that station by `carrierId`, keeps the scan on it, and answers in place; with no need yet, the scan parks and its workflow waits for one |
| 2 | `event_receipt` | commands | `responding_to_uuid`: the scan's `message_id`, `retry_attempt_no`, `committed_at` | The scan is saved |
| 3 | `process_job_create` | commands | `retry`, `action_id` (a UUID from the command, the same on every resend), `process_job_id` (`pj-<need key>`), `process_type`, `processing_mode: PROCESS`, `recipe` with `artifacts` (each file's UNC path on the share, `sha256`, `size_bytes`) and `process_parameters`, `units` with `product_id` (the order), `work_order_id`, `carrier_id`, `nest_id` | The job is kept on the need |
| 4 | `process_job_create_ack` | events | `result: ACCEPTED`, `responding_to_uuid`: the job's `message_id`, `process_job_id`, `detail` | Kept on the line; a refused job settles the need through `plateOut`. A station reads and checks every file before it acknowledges |
| 5 | `process_start` | events | `process_job_id`, `product_id`, `carrier_id`, `recipe_id`, `recipe_version` | Kept on the line and receipted; the end carries the start time |
| 6 | `event_receipt` | commands | `responding_to_uuid`: the start's `message_id` | |
| 7 | `process_end` | events | `execution_status: COMPLETED`, `outcome: PASS` or `FAIL`, `fail_reason_code` (0 on a pass, with `defect_catalog_version` only on a fail), `start_ts`, `stop_ts`, `duration_sec`, `consumed_lots`, `artifacts`, the value measured in `payload` | `plateOut` keeps it on the need; a `FAIL`, or a `FAILED` end after a fault, resolves the need as failed |
| 8 | `event_receipt` | commands | `responding_to_uuid`: the end's `message_id` | |
| 9 | `product_exit` | events | `departure_reason: NORMAL_TRANSFER`, `destination_station_id` | `plateOut` keeps it on the need and resolves the need as done; the unit wakes and parks its next need |
| 10 | `event_receipt` | commands | `responding_to_uuid`: the exit's `message_id` | |

Each receipt confirms one event, as soon as the site has saved it (`MACHINE_RECEIPT_DELAY_MS=0`). The spec receipts the scan, the start, the end, the exit, `reject_complete` and both alarm events; the ack and `connection_status` go at QoS 1 with no receipt. Messages from a station are found by `process_job_id`, and by `carrier_id` when a message has none.

A station takes one carrier at a time unless it has more places (`STATION_CAPACITY` on the mock). Each carrier is its own need, claimed at its own scan and resolved at its own exit, all under the station's fleet account with `serialNumber` naming the station. A fatal station alarm ends every need the station holds as lost, so each unit goes to automated reviewing, and the station's twin opens a `station-servicing` row. Until a person signs the station back, the site answers no scan from it and its plates wait on the conveyor. A station that gives a carrier back (an abort, or a carrier taken off by hand) has its need released by the station's fleet account, which holds the claim, and the conveyor brings the plate round again.

**Files.** The site serves each sales order's files over SMB from a read-only share, `\\site-1\manufacturing`, run beside the broker. A job names each file as `\\site-1\manufacturing\<order dir>\<file>` with its `sha256`; both stations read the frame's outline. A station that cannot read a file, or reads one whose hash differs, acknowledges `REJECTED` with `reason_code: RECIPE_UNAVAILABLE` and lets the carrier go as `REJECTED_ENTRY`; the need fails with that code.

**A carrier with no need at the station** gets a `BYPASS` job when it rides with an order: `recipe` with null ids, no files and no settings. The station acknowledges and the carrier leaves untouched as `BYPASS_TRANSFER`. A carrier no order knows gets no job, so the station holds the plate for a person.

**A scrapped plate.** A plate can ride on down the conveyor after its unit is sent back to printing, when no person takes it off. That plate is scrap: the next station with a reject area (`rejectArea` on its definition; neither station on the tutorial floor has one) gets a `REJECT` job (`processing_mode: REJECT`, null recipe), diverts the plate and reports `reject_complete` with `action_id`, `process_job_id`, `carrier_id` and `location_id`, receipted. A station with no reject area is sent `BYPASS`, and the next station decides again (CR-15). A plate whose unit is still under review is bypassed.

On a real line each machine has one scrap bin: `REJECT` moves the plate into it and a person empties it, and a second reject while the bin is still full stops the machine with a `CRITICAL` alarm. That is not built yet. Until it is, both stations bypass a scrapped plate, and it rides to the end of the line, where the packer takes it off and sends it to automated reviewing, which can send it back to printing.

**Glue.** A station that glues dispenses only from a liner the site has accepted. The glue prep station registers each liner of mixed glue with its batch, the lots of the parts mixed into it and when it was mixed: a person runs **Register Liner** (`registerLiner`), outside the machine protocol, and the site keeps it in knowledge under `glue-liners/<liner>`. Mixed glue is good for 24 hours from mixing unless the registration names its own expiry.

| # | Message | Channel | Fields | What the site does |
|---|---|---|---|---|
| 1 | `input_material_received` | events | `carrier_id` (the liner), `location_id` (the bay), `scan_data`, and `material_id`, `lot_number`, `quantity`, `unit_of_measure`, `material_rejected` all null | Looks the liner up (`materialIn`) |
| 2 | `input_material_received_ack` | commands | `responding_to_uuid` the load's `message_id`, `carrier_id`, `location_id`, `result`, and the batch: `material_id`, `lot_number`, `quantity`, `unit_of_measure`, `valid_until` | `ACCEPTED` for a registered liner still good, and the site keeps it as loaded in that bay (`glue-bays/<station>`); `REJECTED` with `NOT_REGISTERED` or `EXPIRED` otherwise. This answer stands in for the load's `event_receipt` |
| 3 | `input_material_removed` | events | `carrier_id`, `location_id` | Clears the bay (`materialOut`), receipted |

At `process_end` the site keeps the batches loaded in the station's bays on the unit's need, as `glue_lots`, so each insole names the glue it was made with. The station can leave glue out of `consumed_lots`. The station itself refuses a job while it has no accepted glue, acknowledging `REJECTED` with `MATERIAL_NOT_APPROVED`, and it stops dispensing at `valid_until`. On the mock floor the site registers each gluing station's liner itself at start, good for 30 days, as no prep station runs there.

**Each station's profile.** Trimming works as a laser trim: it cuts the frame's outline within `cut_tolerance_mm` and grinds the edge, and reports `trim_offset_mm`. Covering heats a cover to `heater_temp_c`, glues it on and rolls it down, reports `cover_temp_c`, and lists the cover lot it used in `consumed_lots`; its glue is linked by the site, as above. Their alarm codes come from the shared line alarm list, `1xxx` to `8xxx`, with the vendor's own codes in its `10000` range ([`fleets/station/catalog.ts`](../src/fleets/station/catalog.ts)).

**A label the reader cannot read.** The reader tries the plate 3 times, each a `product_entry_scan` `NO_READ` with null `carrier_id` and `scan_data`, then the station holds the plate and raises a `WARNING`. A person cleans or replaces the label; the next read clears the alarm and starts the visit. The site never guesses a carrier from a miss.

**A reviewer steps in.** A failed or lost plate, a packaging rejection, or a reviewer who scans the plate and cancels its need sends the unit to an `automated-reviewing` row. The reviewer chooses the next state and submits, which parks that station's need, then sets the plate on the conveyor. The station's scan claims the need when the plate reaches it. On the mock floor the conveyor broker brings the plate to that station, so a reviewer's choice is all it takes to send a plate anywhere on the line.

**Alarms.** `alarm_occurred` and `alarm_cleared` carry `alarm_uuid`, `alarm_code`, `severity` (`INFO`, `WARNING` or `CRITICAL`), `message` and `caused_stop`; the clear adds `triggered_ts` and `cleared_ts`. Only a `CRITICAL` alarm means the machine has stopped: the twin sends it to servicing for a person. `INFO` and `WARNING` alarms are recorded and change nothing, since a machine keeps working through them and may never clear them (a door opened and closed, a warning left in its log). A fault after the start also ends the product as `FAILED` before the plate is taken off. On the mock floor, a [floor trial](trials.md) has a station fail to read a label (`NO_READ`, which the site keeps on the line and asks no job for), refuse a job, pause, fault, fail a plate, or abort a job, which gives the need back so the plate rides round again.

## Commands sent by hand

A machine's page on the dashboard opens on **Now**: what the machine is doing, the escalation its twin holds open, and anything else open on it. It is the page a line engineer or a maintenance technician keeps up while standing at one machine. The line runs itself, so the twins and the brokers send nearly every command. **Send a command** on that page is for the moments a person takes over: holding a print to look at it, ending one that has gone wrong, moving a plate with the gantry during servicing.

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
| `cancel` | `jobId` | `print.stop`, only for the print it names: the print ends `FAILED` and the unit goes to automated reviewing |
| `print-speed` | `level`: `silent`, `standard`, `sport` or `ludicrous` | `print.print_speed` with `param` 1 to 4 |
| `chamber-light` | `mode`: `on` or `off` | `system.ledctrl` for `chamber_light` |
| `snapshot` | | `pushing.pushall`: a full report |

**The gantry** is sent one action at a time as `schedule_gantry` (see [The gantry moves a plate](#the-gantry-moves-a-plate)); its actions come from the gantry broker, one handoff each. From its row, a person can ask it for its state (`request_gantry_state`) or restore the plates in its nest (`restore_gantry_state`).

**Stations** take the job that answers a scan, and the answer to a liner of glue scanned into a bay.

| Command | Args | The station |
|---|---|---|
| `process_job_create` | `action_id`, `process_job_id`, `process_type`, `processing_mode`, `recipe`, `units` | Works the carrier the job names, passes it on under `BYPASS`, or diverts it under `REJECT` |
| `input_material_received_ack` | `responding_to_uuid`, `carrier_id`, `location_id`, `result`, `reason_code`, `material_id`, `lot_number`, `quantity`, `unit_of_measure`, `valid_until` | Dispenses from the liner until `valid_until` when `ACCEPTED`; leaves it unused when `REJECTED` |

### Where a fleet's commands are declared

```
src/fleets/
  index.ts              one codec per fleet of the site
  command-codec.ts      builds a codec from a list of commands
  printer/
    commands.ts         what a printer may be sent
    codec.ts            Bambu's requests and reports (bambu/)
  spec/                 the line spec both the stations and the gantry speak: envelope, topics, receipts
  gantry/
    commands.ts         none: the gantry is sent one handoff at a time
    codec.ts            its actions as process_job_create, its reports as job events (encode.ts, events.ts)
  station/
    commands.ts         what a station may be sent: the job
    codec.ts            the line spec, routing a station's events to plateIn and plateOut (events.ts)
src/types/fleet-commands.ts   the shape of a command
mock/machines/printer.ts, gantry.ts, station.ts   the machine's side of each command
docs/machine-streams/   the recorded stream of each lifecycle
```

A `commands.ts` file is the whole list for its family. Each entry names the `op`, says in a sentence what it does, and gives a JSON Schema property for each arg. The dashboard builds the command list and each form from these entries, and the gateway checks a command's args against them before it sends. A new command is one entry in `commands.ts` and one case in the mock.

## Add a printer

A fourth printer with the serial number `PRN-004`:

1. **Provision it.** On the dashboard, open the printer fleet's page and choose **Provision a machine**, which opens Invoke on Provision Machine with the fleet filled in: fleet `printer`, machine id `p1s-04`, serial number `PRN-004`, line `line-01`, position `4`, and its cell, model, filament and nozzle. The printers' gateway takes the machine on, listening under `line/v1/site-1/printer/PRN-004/`, and the printer's twin starts.
2. **Reach it.** For a real printer, give the site its host and access code in `BAMBU_HOSTS` and `BAMBU_ACCESS_CODES`; the connector logs in to its broker once the fleet takes the machine. For a mock one, add its ports to `BAMBU_FTPS_PORTS` and `BAMBU_MQTT_PORTS` and start it:

   ```bash
   docker compose run -d --no-deps machines npx tsx mock/main.ts --machine p1s-04 --address PRN-004
   ```

   `--machine` is the machine id and `--address` the serial number. The mock copies the timing and recipes of the first printer on the tutorial floor.

The twin posts a need in `plating`, the gantry sets a plate, and the printer joins the printers on offer.

Provisioning is safe to repeat. A machine whose twin is running keeps that twin, and a machine whose twin has ended gets a new one, so provisioning a stopped machine again puts it back on the floor. The site does this by itself when a twin's run ends in an error: it cancels the escalations that run left open and starts the next generation of the twin from the machine's definition.

`--process trimming` plays a station the same way, copied from the first station of that process.
