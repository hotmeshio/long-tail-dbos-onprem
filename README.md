# long-tail-dbos-onprem

The Acme Eyeglass production site: Long Tail on DBOS, on the factory network. It claims production orders from a cloud, prints the frame in a print cell, finishes it, runs the lens line, fits, packs, and reports the result.

A customer orders a pair of glasses. The cloud reviews the prescription, takes the order and advertises it to the `production` role. This site polls the cloud over outbound HTTPS, claims the order as the bot `site-1`, and downloads its frame file and prescription at claim time. From there the order runs on the factory LAN: a DBOS workflow prints the frame on an idle printer over MQTT, has a gantry move its plate to the conveyor, glues and trims it, hands the lenses along the lens line, and parks at each station where a person works. Every machine has a twin, a workflow that keeps one watch open for the state its machine is in. The last step resolves the cloud's wait, and the cloud books the carrier. An order in progress continues through an internet outage and through a restart of the site.

The cloud half lives in [long-tail-temporal-cloud](https://github.com/hotmeshio/long-tail-temporal-cloud).

## The story, chapter by chapter

Chapters 1, 2 and 7 (the order, the prescription review, shipping) run in the cloud. The site runs the four in between.

| Chapter | What happens | Queues |
|---|---|---|
| 3. The print cell | The frame prints on an idle printer of fleet `print-1` that holds a blank plate. When the print is done, gantry `gantry-01` (fleet `cell-1`) moves the plate to the conveyor, and the printer's twin asks the gantry for a new plate, or sends the printer to a person for service first. | `printer-fleet`, `gantry`, `printer-service`, `print-unload`, `print-servicing` |
| 4. Finishing | The frame rides its plate to the least busy gluer (`glue-01`, `glue-02`), which claims it by plate id and bonds the hinges, then to a trimmer (`trim-01`, `trim-02`). | `gluer`, `trimmer`, `line-operator` |
| 5. Lens line and assembly | Line `line-1` edges the lenses (`edge-01`), mounts them (`mount-01`) and inspects the pair (`inspect-01`). A fitter does the final fit. | `edge-cell`, `mount-cell`, `inspect-cell`, `line-operator`, `hand-mount`, `fitter` |
| 6. Pack | The boxed order waits for its scan into the open bin for its destination (`bin-7`, Portland). A full bin, or a shift lead, ships it. | `package`, `bin`, `shift-lead` |

## How an order moves

1. **Claim.** `POST /api/escalations/claim-by-facets` on the cloud, one atomic call per pass. One site holds each order.
2. **Stage.** The site reads the order, downloads the files named `frame` and `prescription` through signed links into `WORK_DIR/<escalationId>/` and verifies each checksum.
3. **Start.** The `makeGlasses` workflow starts with the cloud escalation id as its workflow id, so each order has one run. Every pass also reads the site's own claims and starts any order that has no run yet.
4. **Print the frame.** The workflow reserves an idle printer that holds a blank plate by ending its twin's `idling` watch; the resolve is guarded, so orders choosing at once each get a printer of their own. It sends the job through the machine gateway over MQTT. The printer fetches the frame file from the site's asset server. When the print is done, the workflow asks the gantry to unload the plate and tells the printer's twin. A printer with no plate, or a gantry that cannot move, opens a `print-unload` escalation instead; the person who clears the plate records good and scrapped parts.
5. **Finish.** The plate rides the conveyor to a gluer, then a trimmer, one handoff per station, each keyed by the plate id.
6. **Lens line.** The unit moves from the edger to the mounting press to the inspection camera, one handoff per station. The inspected pair opens a `fitter` escalation for the final fit.
7. **Pack.** The boxed order opens a `package` escalation and the destination's `bin` escalation collects it. A packer scans the package, then the bin. Each fill of a bin is its own run, and its roster lists the packages of that fill (`binFill`).
8. **Report.** The workflow resolves the cloud escalation by signal key (`production-<orderId>`) with a `ProductionOutcome`. While the cloud is out of reach it retries with capped backoff for as long as it takes.
9. **Clean up.** The order's work directory is removed.

| Situation | What the site does |
|---|---|
| The print stops | A `print-servicing` escalation offers a retry, a manual finish or scrap |
| The gantry cannot move a plate | A person unloads the frame (`print-unload`), or sets the blank plate (`printer-service`) |
| A printer is due for service | Its twin opens a `printer-service` escalation before the next plate; the Machines page shows it `unplated` |
| A gluer or trimmer stops the frame | A `line-operator` escalation offers a retry, a manual finish or scrap |
| A lens station rejects the unit | A `line-operator` escalation offers a manual finish or scrap |
| The mounting press cannot mount | Chosen manual, the unit goes to `hand-mount`, then to `fitter` |
| The order is scrapped | The cloud hears `completed: false` with the reason |
| The cloud is out of reach during intake | The pass is logged and the next one tries again |
| The cloud is out of reach during the report | The report step retries until it lands |
| The site restarts mid-order | DBOS resumes the run from its last completed step |
| The cloud stopped waiting (expired or cancelled) | A `shift-lead` escalation records that the order closed without a report |
| The report already landed | The repeat counts as delivered |

## Roles and queues

Each role owns its form and list schema. The workflow bot `dbos-workflows` opens every escalation.

| Role | Who works it | An escalation is | Answered with |
|---|---|---|---|
| `printer-fleet` | Printers | A frame waiting for a printer, or printing; each printer's twin watch | The printer, over MQTT |
| `gantry` | Gantry `gantry-01` | A plate to load onto or unload from a printer | The gantry, over MQTT |
| `printer-service` | Sam (servicing) | A printer due for service, or one whose plate the gantry could not set | Serviced |
| `print-unload` | Uma (unload) | A printed frame the gantry could not take | Good parts, scrapped parts |
| `print-servicing` | Sam (servicing) | A print that stopped | Retry, manual or scrap |
| `gluer` | Gluers `glue-01`, `glue-02` | A frame at the gluer (`hinge-bond`) | The station, over MQTT |
| `trimmer` | Trimmers `trim-01`, `trim-02` | A frame at the trimmer (`support-trim`) | The station, over MQTT |
| `edge-cell` | Edger `edge-01` | Lenses at the edger (`RCP-EDGE-A`) | The station, over MQTT |
| `mount-cell` | Press `mount-01` | Lenses at the mounting press (`RCP-MOUNT-A`) | The station, over MQTT |
| `inspect-cell` | Camera `inspect-01` | A pair at inspection (`RCP-INSPECT-A`) | The station, over MQTT |
| `line-operator` | Olive (line operator) | A unit that stopped in finishing or on the lens line | Manual or scrap |
| `hand-mount` | Hank (hand mount) | A pair to mount by hand | Received |
| `fitter` | Fay (fitter) | A pair ready for its final fit | Received |
| `package` | Pat (packer) | One boxed order waiting for its bin | A scan into the bin |
| `bin` | Pat (packer) | One open bin per destination | Filling up, or Ship via |
| `shift-lead` | Lee (shift lead) | An order the cloud stopped waiting for | An acknowledgement |

Scan schemes: `11` badge, `12` package (`12:0:A-1042`), `13` bin (`13:0:bin-7`), `21` printer (`21:1:PRN-001`). Scanning a package holds it and names its bin; scanning that bin places it, under the signed-in person or a scanned badge.

The search bar in the header finds every escalation of an order by `orderId`, of a printer by `serialNumber` and of a bin by `binKey`, newest first.

## The machines and their twins

The start config declares four fleets, one per group of machines the site reaches the same way, and each fleet's gateway is the bridge between the MQTT broker and Long Tail: `print-1` (printers `p1s-01` to `p1s-03`), `cell-1` (the gantry), `finish-1` (gluers and trimmers) and `line-1` (the lens line). `src/config/fleets.ts` reads them from `fleets/` and gives the gantry its own codec: the generic protocol plus two commands, `load-plate` and `unload-plate`, each naming a printer and a plate. Workflows never talk to a machine directly. They park escalations on a machine's role: a job to run, a command to send, a watch for what to listen for, a hold while a plate is off. The gateway acts on each and resolves it, and the workflow wakes with the result.

At startup the site starts one twin per machine in service, and another whenever a fleet changes. A twin is a DBOS workflow that parks a `machine-watch` escalation for its machine's state, with the state as its subtype, and sleeps until the gateway resolves it. The **Machines** page reads those watches: each machine's state, what it is working on, and its history, newest first.

| Printer state | Ends when |
|---|---|
| `idling` | An order reserves the printer, a job starts, an alarm is raised, or the printer goes offline |
| `reserved` | The order's job starts; a reservation whose job has not started in five minutes lapses back to `idling` |
| `printing` | The job finishes or stops |
| `unloading` | The order tells the twin the gantry took the plate |
| `unplated` | A blank plate is set, after a service when one is due (every `SERVICE_EVERY` prints) |
| `servicing`, `offline` | The alarm clears, or the printer is back |

Stations (the gantry, gluers, trimmers, the lens line) go `idling`, `working`, `servicing` and `offline`. Every watch for a printer carries its `serialNumber` and, while it holds one, its `plateId`.

## Add a printer

Printers join a running fleet; nothing restarts. Add the machine through the API, copying the fleet's first printer:

```bash
docker compose exec app npm run add-machine -- --machine p1s-04 --address PRN-004 --attr bay=4
```

The fleet's gateway takes it on at once, the site starts its twin, and the twin asks the gantry for a blank plate. On the dashboard the same is **Machines**, a machine, **Edit**; or **Fleets**, `print-1`, **Add a machine**. `--fleet` and `--process` add any other machine the same way.

Play the new printer on the mock floor:

```bash
docker compose run -d --no-deps machines npx tsx mock/main.ts --machine p1s-04 --address PRN-004
```

The site creates one member per human queue at startup. Set `PEOPLE_PASSWORD` and they can sign in.

## Run it locally

Start the cloud stack (`docker compose up -d --build` in `long-tail-temporal-cloud`) and issue this site its key there:

```bash
npm run site-key
```

Copy `.env.example` to `.env`, set `CLOUD_API_KEY` and `CLOUD_BOT_ID` from that output, then start the site:

```bash
docker compose up -d --build
```

| Service | Address |
|---|---|
| Site dashboard and API | http://localhost:3700 (superadmin / l0ngt@1l) |
| Asset server | http://localhost:3701 |
| Postgres | localhost:5437 |
| NATS | localhost:4822 |
| MQTT | localhost:1893 |

The compose file includes a mock floor that plays every machine over MQTT: a printer finishes a job in `PRINT_SECONDS`, the gantry a move in `GANTRY_SECONDS`, a gluer in `GLUE_SECONDS` and every other station in `STATION_SECONDS`. `STATION_REJECTS=inspect-01:A-1044` makes a machine stop an order on its first try. The site reaches the cloud at `http://host.docker.internal:3600` and calls it as its bot, with the key from `.env`.

## Walk an order through

1. On the cloud dashboard (http://localhost:3600), invoke `eyeglassOrderRequest` with `orderId: A-1042` and approve the order there until it reaches `production`.
2. Within a few seconds the site claims it. On http://localhost:3700, **Machines** shows a printer `reserved`, then `printing`, then `unloading` while the gantry is `working`, then `idling` again on a new plate.
3. **Machines**: the frame passes a gluer and a trimmer, then the edger, the press and the camera. Open a machine for its history.
4. Open the `fitter` queue, claim the escalation, tick Received and submit.
5. On **Scan**, scan `12:0:A-1042`, then `13:0:bin-7`. The package escalation closes and the bin escalation counts one order.
6. The site reports to the cloud. The cloud's `production` escalation resolves and a `carrier-pickup` escalation opens there.

## Seed the story

`npm run seed:story` puts one order in the queue of each site chapter, with the cloud out of the picture:

```bash
docker compose exec app npm run seed:story
```

| Order | Stops at | Chapter |
|---|---|---|
| `A-1042` | `package`, with `bin-7` open | 6. Pack |
| `A-1043` | `fitter` | 5. Lens line and assembly |
| `A-1044` | `trimmer`, while a gluer bonds the hinges, then on through finishing and the lens line | 4. Finishing |
| `A-1045` | `printer-fleet`, then on through finishing and the lens line | 3. The print cell |

The script signs in as the admin, starts each order as a `makeGlasses` run with the workflow id `story-<orderId>`, and answers the station escalations ahead of the queue the order stops in. An order that already has a run keeps it, so the script is safe to run again. It runs where the app runs, because the app serves the staged files from `WORK_DIR`; it needs the app, the mock floor and `LT_ADMIN_PASSWORD`. `STORY_SITE_URL`, `STORY_POLL_MS` and `STORY_TIMEOUT_MS` adjust it.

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
  index.ts                  boot: DBOS, Long Tail, machine gateway, intake
  services/intake/          claim, stage, start
  services/asset-server.ts  serves staged files to machines on the LAN
  services/story.ts         the seeded story orders
  services/twins.ts         one twin per machine, started at boot and on fleet changes
  services/onboard.ts       add a machine to a running fleet
  lib/cloud-client/         typed client for the cloud API
  lib/floor-client.ts       the site's own API, as a person at a station uses it
  workflows/make-glasses.ts plan, verify, build, report, clean up
  workflows/print.ts        the frame in the print cell: printer, then gantry
  workflows/printer-twin.ts a printer's twin: watches, plates, service
  workflows/station-twin.ts the twin of the gantry and every station
  workflows/twin-watch.ts   what each state watches for, and the next state
  workflows/finishing.ts    glue, then trim
  workflows/lens-line.ts    edge, mount, inspect, final fit
  workflows/pack.ts         the boxed order and its bin
  workflows/rollup-bin.ts   one open bin per destination
  workflows/report.ts       the outcome, back to the cloud
  activities/               plan, assets, bin, cell and cloud steps
  config/                   roles, fleets, scan schemes, people, workers, workflow bot
  modules/                  config (env) and constants
  types/production.ts       the order and outcome shapes shared with the cloud
fleets/printers.json        fleet print-1: the printers
fleets/cell.json            fleet cell-1: the gantry
fleets/finishing.json       fleet finish-1: gluers and trimmers
fleets/lens-line.json       fleet line-1: the lens line
mock/                       mock printers, gantry and stations
scripts/seed-story.ts       npm run seed:story
scripts/add-machine.ts      npm run add-machine
deploy/cdk/                 AWS side of the site: registry, cluster, role, secrets, backups, logs
deploy/machine/             Site machine: provisioning, registration, the services beside the app
```

The roles, fleets and scan schemes are owned by code: every boot applies `src/config/` and the fleet files to the site's database. The printers' fleet is the exception (`reset: false`): the registry owns it after its first boot, so a printer added from the dashboard or the API stays.

## Tests

```bash
npm test                   # unit, mocked
npm run test:integration   # both compose stacks running
npm run typecheck
```

The integration test drives an order from the cloud to the site and back four ways: straight through, with the site restarted at the final fit, with the cloud paused during the report, and with the cloud wait expired before the site finishes. It restarts and pauses containers through `docker compose -p`, using the project names `long-tail-dbos-onprem` and `long-tail-temporal-cloud` (`SITE_COMPOSE_PROJECT`, `CLOUD_COMPOSE_PROJECT`).

## Configuration

`.env.example` lists every variable with its local default. `DBOS__VMID` stays the same across restarts so the site recovers its own orders.
