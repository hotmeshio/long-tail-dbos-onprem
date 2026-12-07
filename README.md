# long-tail-dbos-onprem

The Acme Eyeglass production site: Long Tail on DBOS, on the factory network. It claims production orders from a cloud, prints each frame, edges, mounts and inspects the lenses, packs the order, and reports the result.

A customer orders a pair of glasses. The cloud reviews the prescription, takes the order and advertises it to the `production` role. This site reaches the cloud over outbound HTTPS, claims the order as the bot `site-1`, and downloads its frame file and prescription at claim time. From there the order runs on the factory LAN as a DBOS workflow that posts one need at a time: an escalation in the queue of the step the order is waiting for. Machines post what they offer the same way. Brokers bind a need to an offer, the machine does the work and resolves the need, and the order moves to its next step. The last step resolves the cloud's wait, and the cloud books the carrier. An order in progress continues through an internet outage and through a restart of the site.

The cloud half lives in [long-tail-temporal-cloud](https://github.com/hotmeshio/long-tail-temporal-cloud).

## Needs, offers and brokers

Every wait on the floor is an escalation, and every queue is a role.

| Term | What it is | Example |
|---|---|---|
| Need | An escalation an order or a machine posts for work it is waiting for | Order `A-1042` in `printing`; printer `PRN-001` in `harvesting` |
| Offer | The escalation a machine's twin keeps open while the machine can take work | Printer `PRN-002` in `printers`, state `idling` |
| Twin | A DBOS workflow per machine that keeps one escalation open for the state the machine is in | `printerTwin`, `gantryTwin`, `stationTwin` |
| Broker | A function Long Tail runs when an escalation changes on the queues it reads; it pairs needs with offers under a policy | `printing`, `gantry`, `intake` |
| Bind | One atomic call that claims the need for the machine and resolves the machine's offer with the job | `lt.escalations.bind` |

The site runs three brokers (`src/brokers/`). Each reads the queues, asks a policy for a decision, and binds. The policies are pure functions in `src/policy/`.

| Broker | Wakes on | What it does | Policy |
|---|---|---|---|
| `printing` | `printing`, `printers` | Binds each order that needs a frame to an idle printer of the same model and filament | The most urgent order chooses first, a reprint ahead of a first print, and takes the printer idle longest (`pair-prints.ts`) |
| `gantry` | `harvesting`, `plating`, `gantry` | Sends the free gantry to one printer | It heads for the printer waiting longest and serves the nearest printer on the way (`next-stop.ts`) |
| `intake` | Every 15 seconds | Claims this site's orders from the cloud, stages their files and starts a run for each | One atomic claim per pass |

The **Brokers** page on the dashboard lists each broker with its last pass and its counts.

## How an order moves

1. **Claim.** The intake broker calls `POST /api/escalations/claim-by-facets` on the cloud, one atomic call per pass. One site holds each order.
2. **Stage.** The site downloads the files named `frame` and `prescription` through signed links into `WORK_DIR/<escalationId>/` and verifies each checksum.
3. **Start.** The `makeGlasses` workflow starts with the cloud escalation id as its workflow id, so each order has one run.
4. **Print.** The order posts a need in `printing` with its printer model, filament and frame file. The printing broker binds it to an idle printer. The printer's twin sends the job over MQTT, and the printer fetches the frame file from the site's asset server. The order's need stays open while the frame is on the printer.
5. **Harvest and plate.** The printer's twin posts a need in `harvesting`. The gantry broker sends the gantry, which lifts the plate onto the conveyor and sets a blank one in a single visit. With the plate off the printer, the twin resolves the order's `printing` need with the plate the frame is on, and the order moves to its next step. A printer with a bare bed posts a need in `plating` the same way.
6. **Edge, mount, inspect.** The order posts a need in `edging` that names its plate. When the plate reaches the edger, the station scans it and the `plateIn` workflow claims the need by plate serial and answers with the job. When the station reports the end of its work, `plateOut` resolves the need as that station. Mounting and inspecting run the same way.
7. **Pack.** The boxed order opens a `package` escalation and the destination's `bin` escalation collects it. A packer scans the package, then the bin. A bin that closes while boxed orders for its destination still wait opens the next one for them.
8. **Report.** The workflow resolves the cloud escalation by signal key (`production-<orderId>`) with a `ProductionOutcome`. While the cloud is out of reach it retries with capped backoff for as long as it takes.
9. **Clean up.** The order's work directory is removed.

| Situation | What the site does |
|---|---|
| A print fails | The order posts its need again as a reprint, ahead of first prints; after three prints a person reviews it |
| A station fails the plate | The order goes to `reviewing`, where the reviewer chooses the next step: reprint, a station, or scrap |
| The reviewer cancels an order's need | The order's workflow wakes and posts the order in `reviewing`; the station of the step the reviewer chooses is sent the plate, and the order carries on from there |
| The reviewer cancels a printer's `harvesting` need | The order on the plate goes to `reviewing` and the printer to `print-servicing` with `code: harvest-cancelled` |
| A station faults while holding a plate | Its twin ends the need as lost and the order prints again |
| A printer raises an alarm or runs out of filament | Its twin moves to `print-servicing` with the alarm code; a person signs the machine back |
| The gantry cannot move | Its twin moves to `gantry-servicing`; a person works the `harvesting` and `plating` needs meanwhile |
| The gantry finds no part on the bed | The move fails with `code: no-part-on-bed`; the printer's `harvesting` need is posted again and the gantry's twin moves to `gantry-servicing` with that code |
| A printer or the gantry drops off the network | Its twin moves to `offline`, holds its plate and takes no work; it returns to work by itself when the machine is seen again, and moves to servicing with `code: offline` after `MACHINE_OFFLINE_GRACE` (one hour) |
| A twin's run fails | The site cancels the escalations that run left open and starts a new twin from the machine's definition, in the machine's first state; a machine whose twin fails again within five minutes waits for a person to provision it |
| A plate reaches a station ahead of its order's need | `plateIn` asks again for twenty seconds, then answers the station |
| The order is scrapped | The cloud hears `completed: false` with the reason |
| The cloud is out of reach during intake | The pass is logged and the next one tries again |
| The cloud is out of reach during the report | The report step retries until it lands |
| The site restarts mid-order | DBOS resumes the run from its last completed step |
| The cloud stopped waiting (expired or cancelled) | A `shift-lead` escalation records that the order closed without a report |

## Roles and queues

Each role owns its form and list schema. The workflow bot `dbos-workflows` opens the orders' escalations, and each fleet's machines act as the fleet's one account, `line-controller-{site}-{fleet}`; an escalation names its machine in `serialNumber`.

| Role | An escalation is | Ended by |
|---|---|---|
| `printers` | A printer's current state: `plating`, `idling`, `printing`, `harvesting`, `print-servicing` or `offline` | The printing broker, the printer over MQTT, or the gantry |
| `gantry` | The gantry's current state: `waiting`, `working`, `gantry-servicing` or `offline` | The gantry broker, or the gantry over MQTT |
| `stations` | A station's current state: `running`, `servicing` or `offline` | The station over MQTT |
| `printing` | An order that needs its frame printed | The printer that printed it |
| `edging`, `mounting`, `inspecting` | An order whose plate waits for that station | The station that worked the plate |
| `reviewing` | An order that stopped, or that the reviewer sent here | Olive or Lee, with the next step |
| `harvesting` | A printer whose printed plate waits to be lifted off, with the order it printed | The gantry, Uma or Olive |
| `plating` | A printer that needs a blank plate | The gantry, or Uma |
| `print-servicing`, `gantry-servicing` | A machine a person looks at | Sam, signing the machine back |
| `package` | One boxed order waiting for its bin | Pat, with a scan into the bin |
| `bin` | One open bin per destination | Filling up, or Ship via |
| `shift-lead` | An order the cloud stopped waiting for | Lee, with an acknowledgement |

The site creates one member per human queue at startup: Uma (plates), Sam (servicing), Olive (reviewer), Pat (packer) and Lee (shift lead). Set `PEOPLE_PASSWORD` and they can sign in.

Olive is the reviewer. She works `reviewing` and holds a seat on every queue a machine works (`printing`, `plating`, `harvesting`, `edging`, `mounting`, `inspecting`), so she can step in on any order at any step. Cancel is her way to bring an order to `reviewing`:

1. She scans the plate (`22:0:<plateSerial>`) and chooses **Send to reviewing**, or cancels the order's need from its queue.
2. The order's workflow wakes and posts the order in `reviewing`.
3. She opens it there and chooses the next step: print again, edging, mounting, inspecting, packing, or scrap.
4. The workflow calls the plate to the station of that step (`product_entry_call`) and posts a need there. The station brings the plate in, scans it, and works it as it does any other.

Scan schemes: `11` badge, `12` package (`12:0:A-1042`), `13` bin (`13:0:bin-7`), `21` printer (`21:1:PRN-001`), `22` plate. Scanning a package holds it and names its bin; scanning that bin places it. Scanning a printer opens what it waits on a person for. Scanning a plate shows the order riding it and offers the reviewer **Send to reviewing**.

The Pace Board follows an order through Printing, Harvesting, Edging, Mounting, Inspecting and Packaging.

The search bar in the header finds every escalation of an order by `orderId`, including each printer, gantry and station escalation that worked it, of a machine by `serialNumber`, of a plate by `plateSerial` and of a bin by `binKey`, newest first.

## The machines and their twins

The tutorial floor (`src/floor/tutorial-floor.ts`) is three printers in a row, a gantry over them and three stations on a conveyor, in three fleets:

| Fleet | Machines | Twin |
|---|---|---|
| `printers` | `p1s-01` to `p1s-03` (`PRN-001` to `PRN-003`) | `printerTwin` |
| `gantry` | `gantry-01` | `gantryTwin` |
| `stations` | `edge-01`, `mount-01`, `inspect-01` | `stationTwin` |

A fleet is declared when its first machine is provisioned, and its gateway is the bridge between the MQTT broker and Long Tail. Each fleet has a codec (`src/fleets/`) that names the commands its machines take and the messages they send; [docs/machines.md](docs/machines.md#commands-sent-by-hand) lists them.

| Printer state | Ends when |
|---|---|
| `plating` | The gantry or a person sets a blank plate |
| `idling` | The printing broker binds an order to it, or the printer goes offline |
| `printing` | The job finishes or stops |
| `harvesting` | The gantry or a person lifts the plate off |
| `print-servicing` | A person signs the machine back |
| `offline` | The printer is seen again and idles on the plate it held, or the grace period runs out and it moves to `print-servicing` |

The **Machines** page reads these escalations: each machine's state, what it is working on, and its history, newest first. At start the site retires every fleet, floor role and machine account that its code no longer declares, and seats each person on the queues declared for them, so the Machines page, the Pace Board and the user list show the current floor.

A twin that ends in an error is restarted by the site (`src/workflows/twin-restart.ts`). The new twin takes the next generation of the machine's workflow id and begins as a newly provisioned machine does: a printer asks for a plate in `plating`. The site logs `site.twin.failed` with the error and `site.twin.restarted` with the new workflow id.

[Machines on the wire](docs/machines.md) lists the MQTT topics and the full message stream of each machine's lifecycle.

## Run it locally

Copy `.env.example` to `.env`, then start the site:

```bash
docker compose up -d --build
```

With `SITE_FLOOR=tutorial`, the compose default, the site provisions the tutorial floor at start: it runs the `provisionMachine` workflow once per machine, one at a time, before it takes its first order. Each run adds the machine to its fleet and starts its twin; a machine already on the floor keeps its twin. `npm run floor:provision` does the same against a running site.

| Service | Address | Override |
|---|---|---|
| Site dashboard and API | http://localhost:3700 (superadmin / l0ngt@1l) | `APP_PORT` |
| Asset server | http://localhost:3701 | `ASSET_HOST_PORT` |
| Postgres | localhost:5437 | `POSTGRES_HOST_PORT` |
| NATS | localhost:4822 | `NATS_HOST_PORT` |
| MQTT | localhost:1893 | `MQTT_HOST_PORT` |

The compose file includes a mock floor that plays every machine over MQTT: a printer finishes a job in `PRINT_SECONDS`, the gantry a move in `GANTRY_SECONDS` and a station a job in `STATION_SECONDS`. Each printer's spool lasts `SPOOL_PRINTS` prints (8), then the printer raises `filament-out` and waits in `print-servicing`. Each of these raises trouble once: `PRINTER_ALARMS=p1s-02:nozzle-clog@40`, `GANTRY_REFUSES=1`, `GANTRY_EMPTY_BEDS=1`, `STATION_FAILS=inspect-01:A-1044`, `STATION_PAUSES=mount-01:A-1043`, `STATION_FAULTS=edge-01:A-1045`.

To take orders from a cloud, start the cloud stack (`docker compose up -d --build` in `long-tail-temporal-cloud`), run `npm run site-key` there, and set `CLOUD_API_KEY` and `CLOUD_BOT_ID` in `.env` from its output. The site reaches the cloud at `http://host.docker.internal:3600`. With the cloud away the intake broker logs each pass and the floor runs seeded orders.

## Seed the story

`npm run seed:story` starts four orders, `A-1042` to `A-1045`, with the cloud out of the picture:

```bash
docker compose exec app npm run seed:story
```

Each order starts as a `makeGlasses` run with the workflow id `story-<orderId>`, and the brokers, machines and twins take it from there. Four orders share three printers, so one waits in `printing` for the first printer to come back to `idling`. Every order ends in `package` with one `bin` open, waiting for Pat. An order that already has a run keeps it, so the script is safe to run again. It runs where the app runs, because the app serves the staged files from `WORK_DIR`.

## Walk an order through

1. Seed the story, or on the cloud dashboard (http://localhost:3600) invoke `eyeglassOrderRequest` with `orderId: A-1042` and approve it until it reaches `production`.
2. On http://localhost:3700, **Brokers** shows the printing broker's pass with what it matched. **Machines** shows a printer `printing`, then `harvesting` while the gantry is `working`, then `idling` again on a blank plate.
3. The order's need moves through `edging`, `mounting` and `inspecting` as its plate rides the conveyor. Search the order id in the header for every escalation it opened.
4. On **Scan**, scan the package (`12:0:A-1042`), then the bin it names. The package escalation closes and the bin escalation counts one order.
5. The site reports to the cloud. The cloud's `production` escalation resolves and a `carrier-pickup` escalation opens there.

## Stand in for a station

A person can speak for a station. On the dashboard, open Invoke and choose Plate In or Plate Out. Plate In asks for the station and the plate serial, and admits the plate when the order on it has a need at that station. Plate Out asks for the same two fields and an outcome: Passed resolves the need and moves the order on, Failed resolves it as failed with the reason given, and Refused gives the need back to its queue. `src/floor/plate-request.ts` turns the form into the message a station sends.

## Add a machine

Machines join a running site. On the dashboard, open Invoke and choose Provision Machine. The form asks for the fleet and the machine id, then the fields that fleet uses: a printer's position, model and filament, or a station's process and recipe. `src/floor/machine-request.ts` fills in the rest of the definition for each kind. The fleet's gateway takes the machine on at once and its twin starts. A new printer posts a need in `plating`, the gantry sets its plate, and it joins the printers on offer.

Play a new printer on the mock floor, under the serial number given at provisioning:

```bash
docker compose run -d --no-deps machines npx tsx mock/main.ts --machine p1s-04 --address PRN-004
```

## Connect to a deployed cloud

Run `npm run site-key` against the deployed cloud and give the site the three values it prints:

```bash
CLOUD_URL=https://cloud.example.com
CLOUD_API_KEY=lt_bot_...
CLOUD_BOT_ID=...
```

Each call to the cloud carries the key, and the cloud validates it with one indexed read.

## Deploy

The site runs on a machine on the factory LAN, registered with AWS through ECS Anywhere. Postgres, NATS and Mosquitto run as services on the machine and start with or without internet; the app runs as an ECS service, so a version tag pushed to GitHub builds the image and updates the machine. Backups go to S3, logs to CloudWatch, and an alarm fires when the machine has been silent for three hours.

[deploy/README.md](deploy/README.md) covers the stacks, the secrets and the first deploy. [docs/provision-machine.md](docs/provision-machine.md) takes a fresh Ubuntu host, or a Linux VM on a Mac, to a running site.

## Layout

```
src/
  index.ts                 boot: DBOS, Long Tail, brokers, machine gateways
  brokers/                 printing, gantry and intake: read the queues, ask a policy, bind
  policy/                  the decisions, as pure functions
  floor/tutorial-floor.ts  the machines the tutorial floor runs
  fleets/                  each fleet's commands and codec: printers, gantry, stations
  services/                intake (claim, stage, start), the asset server, the story orders
  lib/                     typed clients for the cloud API and the site's own API
  workflows/               the order, the twins, plates in and out, provisioning, pack, report
  activities/              the steps the workflows call
  config/                  roles, scan schemes, search, people, workers, workflow bot
  modules/                 config (env) and constants
  types/                   the order and outcome shapes shared with the cloud
mock/                      mock printers, gantry, stations and the conveyor
scripts/provision-floor.ts npm run floor:provision
scripts/seed-story.ts      npm run seed:story
deploy/cdk/                AWS side of the site: registry, cluster, role, secrets, backups, logs
deploy/machine/            Site machine: provisioning, registration, the services beside the app
```

The roles and scan schemes are owned by code: every boot applies `src/config/` to the site's database. The machine registry owns the fleets, so a provisioned machine stays across restarts.

## Tests

```bash
npm test            # unit, mocked
npm run typecheck
```

## Configuration

`.env.example` lists every variable with its local default. `DBOS__VMID` stays the same across restarts so the site recovers its own orders.
