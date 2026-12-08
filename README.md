# long-tail-dbos-onprem

The Acme Eyeglass manufacturer: Long Tail on DBOS, on the factory network. It claims manufacturing orders from a cloud, prints each frame, edges, mounts and inspects the lenses, packs the order, and reports the result.

A customer orders a pair of glasses. The cloud reviews the prescription, takes the order and advertises it to the `manufacturing` role. This site reaches the cloud over outbound HTTPS, claims the order as the bot `site-1`, and downloads its frame file and prescription at claim time. From there the order runs on the factory LAN as a DBOS workflow that posts one need at a time: an escalation in the queue of the step the order is waiting for. Machines post what they offer the same way. Brokers bind a need to an offer, the machine does the work and resolves the need, and the order moves to its next step. The last step resolves the cloud's wait, and the cloud books the carrier. An order in progress continues through an internet outage and through a restart of the site.

The cloud half lives in [long-tail-temporal-cloud](https://github.com/hotmeshio/long-tail-temporal-cloud). The handoff between the two is told in [The queue is the network edge](https://hotmesh.io/blog/the-queue-is-the-network-edge).

## Learn from this repo

This repo is a working site and a tutorial. Each principle below lives in one place in the code, and each has a post or a doc that teaches it.

| Principle | Where it lives | Read more |
|---|---|---|
| [Every wait is an escalation](#every-wait-is-an-escalation) | [`src/workflows/order/`](src/workflows/order/) | [Reviewer steps in](https://hotmesh.io/blog/reviewer-steps-in), [Concepts](https://hotmesh.io/docs/start/concepts/) |
| [A twin keeps one row open per machine](#a-twin-keeps-one-row-open-per-machine) | [`src/workflows/twins/`](src/workflows/twins/) | [It's Alive: digital twins](https://hotmesh.io/blog/its-alive-introducing-digital-twins), [Machines](https://hotmesh.io/docs/build/machines/) |
| [The codec is the form](#the-codec-is-the-form) | [`src/fleets/`](src/fleets/) | [The codec is the form](https://hotmesh.io/blog/the-codec-is-the-form) |
| [Brokers pair needs with offers](#brokers-pair-needs-with-offers) | [`src/brokers/`](src/brokers/) | [Your queue is a market](https://hotmesh.io/blog/your-queue-is-a-market) |
| [The queue is the network edge](#the-queue-is-the-network-edge) | [`src/brokers/cloud-intake/`](src/brokers/cloud-intake/) | [The queue is the network edge](https://hotmesh.io/blog/the-queue-is-the-network-edge) |
| [People, machines and agents resolve the same rows](#people-machines-and-agents-resolve-the-same-rows) | [`src/config/`](src/config/), [`mock/`](mock/) | [Machines resolve rows too](https://hotmesh.io/blog/machines-resolve-rows-too), [A barcode is an API call](https://hotmesh.io/blog/a-barcode-is-an-api-call) |
| [Code owns the configuration](#code-owns-the-configuration) | [`src/config/`](src/config/) | [Forms](https://hotmesh.io/docs/reference/forms/) |

To read the code in order, start at [`src/README.md`](src/README.md). To run everything on one laptop, go to [Run the full simulation](#run-the-full-simulation).

## The repo

```
src/                         the site: Long Tail on DBOS
  index.ts                   boot: DBOS, Long Tail, brokers, machine gateways
  workflows/                 durable workflows, by what they follow
    order/                   one order, one need at a time, to the pack bench and the cloud report
    twins/                   one never-ending workflow per machine: printer, gantry, station
    plates/                  a station asks about a plate, the site answers
    provisioning/            add a machine to its fleet and start its twin
  activities/                the checkpointed steps the workflows call
    order/                   read the plan, verify and clean the order's files
    escalations/             find, resolve, release and cancel needs; plates; bins
    cloud/                   report the outcome to the cloud
    machines/                add a machine to its fleet
  brokers/                   read the queues, ask a policy, bind
    printing/                orders to idle printers (policy: pair-prints)
    gantry/                  the free gantry to the next printer (policy: next-stop)
    cloud-intake/            claim cloud orders on a loop, stage their files, start their runs
  fleets/                    each fleet's commands and codec: printer, gantry, station
  floor/                     the tutorial floor, and the requests a person makes for a machine or a plate
  config/                    roles, forms, scan schemes, search, people, workers, the workflow bot
  services/                  asset server, floor provisioning, stale cleanup, the story orders
  lib/                       typed clients for the cloud API and the site's own API, DBOS helpers
  modules/                   config (env) and constants
  types/                     the order and outcome shapes shared with the cloud
mock/                        the other side of the wire: printers, gantry, stations, conveyor
scripts/                     npm run floor:provision, npm run seed:story
docs/                        machines on the wire, recorded message streams, provisioning a host
deploy/                      AWS (CDK) and the site machine's services
tests/unit/                  one test file per module, mirroring src/ and mock/
```

Each folder with a README tells its part: [workflows](src/workflows/README.md), [activities](src/activities/README.md), [brokers](src/brokers/README.md), [cloud intake](src/brokers/cloud-intake/README.md), [fleets](src/fleets/README.md), [mock floor](mock/README.md).

## Every wait is an escalation

An order on this site is a DBOS workflow, [`makeGlasses`](src/workflows/order/make-glasses.ts). It posts one need at a time: an escalation in the queue of the step it is waiting for. Whoever serves that step resolves the escalation, and the workflow wakes with the answer. The machine that serves it, the person who steps in and the agent that packs all end the same row.

| Term | What it is | Example |
|---|---|---|
| Need | An escalation an order or a machine posts for work it is waiting for | Order `A-1042` in `printing`; printer `PRN-001` in `harvesting` |
| Offer | The escalation a machine's twin keeps open while the machine can take work | Printer `PRN-002` in `printer`, state `idling` |
| Twin | A DBOS workflow per machine that keeps one escalation open for the state the machine is in | `printerTwin`, `gantryTwin`, `stationTwin` |
| Broker | A function Long Tail runs when an escalation changes on the queues it reads; it pairs needs with offers under a policy | `printing`, `gantry`, `intake` |
| Bind | One atomic call that claims the need for the machine and resolves the machine's offer with the job | `lt.escalations.bind` |

### How an order moves

1. **Claim.** The intake broker calls `POST /api/escalations/claim-by-facets` on the cloud, one atomic call per pass. One site holds each order.
2. **Stage.** The site downloads the files named `frame` and `prescription` through signed links into `WORK_DIR/<escalationId>/` and verifies each checksum.
3. **Start.** The `makeGlasses` workflow starts with the cloud escalation id as its workflow id, so each order has one run.
4. **Print.** The order posts a need in `printing` with its printer model, filament and frame file. The printing broker binds it to an idle printer. The printer's twin puts the frame file on the printer's SD card over FTPS, then the gateway sends Bambu's `print.project_file` naming it, and the printer reports its progress in `push_status`. The order's need stays open while the frame is on the printer.
5. **Harvest and plate.** The printer's twin posts a need in `harvesting`. The gantry broker sends the gantry, which lifts the plate onto the conveyor and sets a blank one in a single visit. With the plate off the printer, the twin resolves the order's `printing` need with the plate the frame is on, and the order moves to its next step. A printer with a bare bed posts a need in `plating` the same way.
6. **Edge, mount, inspect.** Once the plate is harvested, the order parks a need in `edging` that names its plate, long before the plate rides the conveyor to the edger. The edger scans the plate in (`product_entry_scan` with its `carrier_id`), and the `plateIn` workflow claims the parked need by `carrierId` and answers with the job (`process_job_create`). Every message the station sends after that is kept on the need, each event is confirmed with its own `event_receipt`, and the plate's exit resolves it. The stations speak the line spec ([Machines on the wire](docs/machines.md#a-station-works-a-carrier)). The order wakes and parks its need in `mounting`. Mounting and inspecting run the same way.
7. **Pack.** The boxed order opens a `packaging` escalation and the destination's `bin` escalation collects it. A packer scans the package, then the bin. A bin that closes while boxed orders for its destination still wait opens the next one for them.
8. **Report.** The workflow resolves the cloud escalation by signal key (`manufacturing-<orderId>`) with a `ManufacturingOutcome`. While the cloud is out of reach it retries with capped backoff for as long as it takes.
9. **Clean up.** The order's work directory is removed.

[`src/workflows/README.md`](src/workflows/README.md) lists every workflow, what it waits on and who ends the wait.

### When something goes wrong

| Situation | What the site does |
|---|---|
| A print fails | The order posts its need again as a reprint, ahead of first prints; after three prints a person reviews it |
| A station fails the plate | The order goes to the `reviewer`, who chooses the next step: reprint, a station, or scrap |
| The reviewer cancels an order's need | The order's workflow wakes and posts the order for the `reviewer`; the reviewer sets the plate on the conveyor upstream of the station they choose, and the order parks that station's need |
| The reviewer cancels a printer's `harvesting` need | The order on the plate goes to the `reviewer` and the printer to `print-servicing` with `code: harvest-cancelled` |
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

## A twin keeps one row open per machine

Every machine has a twin: a DBOS workflow in [`src/workflows/twins/`](src/workflows/twins/) that keeps one escalation open for the state the machine is in. The fleet's gateway hears the machine over MQTT and wakes the twin when the state ends. Every escalation carries the machine's `serialNumber`, so a machine's history is one facet search.

The tutorial floor ([`src/floor/tutorial-floor.ts`](src/floor/tutorial-floor.ts)) is three printers in a row, a gantry over them and three stations on a conveyor, in three fleets:

| Fleet | Machines | Twin |
|---|---|---|
| `printer` | `p1s-01` to `p1s-03` (`PRN-001` to `PRN-003`) | `printerTwin` |
| `gantry` | `gantry-01` | `gantryTwin` |
| `line-01` | `edge-01`, `mount-01`, `inspect-01`, each named on the wire by its UUID | `stationTwin` |

| Printer state | Ends when |
|---|---|
| `plating` | The gantry or a person sets a blank plate |
| `idling` | The printing broker binds an order to it, or the printer goes offline |
| `printing` | The job finishes or stops |
| `harvesting` | The gantry or a person lifts the plate off |
| `print-servicing` | A person signs the machine back |
| `offline` | The printer is seen again and idles on the plate it held, or the grace period runs out and it moves to `print-servicing` |

Each state is a pure function in a `*-states.ts` file beside its twin (for example [`printer-states.ts`](src/workflows/twins/printer/printer-states.ts)), so the whole state machine reads and tests without DBOS.

The **Machines** page reads these escalations: each machine's state, what it is working on, and its history, newest first. At start the site retires every fleet, floor role and machine account that its code no longer declares, and seats each person on the queues declared for them, so the Machines page, the Pace Board and the user list show the current floor.

A twin that ends in an error is restarted by the site ([`src/workflows/twins/twin-restart.ts`](src/workflows/twins/twin-restart.ts)). The new twin takes the next generation of the machine's workflow id and begins as a newly provisioned machine does: a printer asks for a plate in `plating`. The site logs `site.twin.failed` with the error and `site.twin.restarted` with the new workflow id.

## The codec is the form

A form translates an escalation for a person. A codec translates the same escalation for a machine. Each fleet has a codec in [`src/fleets/`](src/fleets/) that names the commands its machines take and the messages they send. The dashboard builds each command form from the same declaration, and the gateway checks a command's args against it before it sends.

A fleet is declared when its first machine is provisioned, and its gateway is the bridge between the MQTT broker and Long Tail. Each fleet's machines act as the fleet's one account, `line-controller-{site}-{fleet}`; an escalation names its machine in `serialNumber`.

[`src/fleets/README.md`](src/fleets/README.md) walks each codec. [Machines on the wire](docs/machines.md) lists the MQTT topics, the commands sent by hand, and the full message stream of each machine's lifecycle.

## Brokers pair needs with offers

The site runs three brokers ([`src/brokers/`](src/brokers/)). Each reads the queues, asks a policy for a decision, and binds. Each policy is a pure function beside its broker.

| Broker | Wakes on | What it does | Policy |
|---|---|---|---|
| `printing` | `printing`, `printer` | Binds each order that needs a frame to an idle printer of the same model and filament | The most urgent order chooses first, a reprint ahead of a first print, and takes the printer idle longest ([`pair-prints.ts`](src/brokers/printing/pair-prints.ts)) |
| `gantry` | `harvesting`, `plating`, `gantry` | Sends the free gantry to one printer | It heads for the printer waiting longest and serves the nearest printer on the way ([`next-stop.ts`](src/brokers/gantry/next-stop.ts)) |
| `intake` | Every 15 seconds | Claims this site's orders from the cloud, stages their files and starts a run for each | One atomic claim per pass |

The **Brokers** page on the dashboard lists each broker with its last pass and its counts.

## The queue is the network edge

The site makes every connection. The intake broker ([`src/brokers/cloud-intake/`](src/brokers/cloud-intake/)) reaches out to the cloud every 15 seconds over HTTPS, claims the orders advertised to `manufacturing` in one atomic call, stages their files, and starts one `makeGlasses` run per order, with the cloud escalation id as the workflow id. The order's last step resolves the cloud's wait by signal key. While the link is down, the floor keeps working and the report retries until it lands.

[`src/brokers/cloud-intake/README.md`](src/brokers/cloud-intake/README.md) walks one pass.

## People, machines and agents resolve the same rows

A machine resolves a need over MQTT through its fleet's gateway. A person resolves the same need from the dashboard, a form or a scan. An agent resolves it over MCP. The order's workflow wakes the same way for each.

### Roles and queues

Each role owns its form and list schema. The workflow bot `dbos-workflows` opens the orders' escalations.

| Role | An escalation is | Ended by |
|---|---|---|
| `printer` | A printer's current state: `plating`, `idling`, `printing`, `harvesting`, `print-servicing` or `offline` | The printing broker, the printer over MQTT, or the gantry |
| `gantry` | The gantry's current state: `waiting`, `working`, `gantry-servicing` or `offline` | The gantry broker, or the gantry over MQTT |
| `station` | A station's current state: `running`, `servicing` or `offline` | The station over MQTT |
| `printing` | An order that needs its frame printed | The printer that printed it |
| `edging`, `mounting`, `inspecting` | An order whose plate waits for that station | The station that worked the plate |
| `reviewer` | An order that stopped, or that the reviewer stopped | Olive or Lee, with the next step |
| `harvesting` | A printer whose printed plate waits to be lifted off, with the order it printed | The gantry, Uma or Olive |
| `plating` | A printer that needs a blank plate | The gantry, or Uma |
| `print-servicing`, `gantry-servicing` | A machine a person looks at | Sam, signing the machine back |
| `packaging` | One boxed order waiting for its bin | Pat, with a scan into the bin |
| `bin` | One open bin per destination | Filling up, or Ship via |
| `shift-lead` | An order the cloud stopped waiting for | Lee, with an acknowledgement |

Every row's description is a short sentence that leads with the id a person scans for. A need reads as who needs what: `T-8407 needs edging`, `PRN-001 needs plating`. A machine's row reads as its state: `PRN-001 is printing T-8407`, `gantry-01 is waiting`, `edge-01 is running`. Commands read as the move: `gantry-01 swaps the plate on PRN-001 for T-8407`.

The site creates one member per human queue at startup ([`src/config/people.ts`](src/config/people.ts)): Uma (plates), Sam (servicing), Olive (reviewer), Pat (packer) and Lee (shift lead). Set `PEOPLE_PASSWORD` and they can sign in.

### The reviewer steps in

Olive is the reviewer. She works the `reviewer` queue and holds a seat on every queue a machine works (`printing`, `plating`, `harvesting`, `edging`, `mounting`, `inspecting`), so she can step in on any order at any step. An order never goes back: cancel is her way to bring it to her own queue, and the order moves on from there.

1. Before a station scans the plate in, she scans it (`22:0:<carrierId>`) and chooses **Send to the reviewer**, or cancels the order's need from its queue.
2. The order's workflow wakes and posts the order in `reviewer`.
3. She works the plate by hand, opens the order there and chooses the next state: print again, edging, mounting, inspecting, pack, or scrap. For a station she sets the plate on the conveyor upstream of it, then submits.
4. The workflow parks a need for that state, as if nothing happened. The station scans the plate in when it arrives, and from the scan on the plate is the station's.

### Scans

Scan schemes ([`src/config/scan-schemes.ts`](src/config/scan-schemes.ts)): `11` badge, `12` package (`12:0:A-1042`), `13` bin (`13:0:bin-7`), `21` printer (`21:1:PRN-001`), `22` plate. Scanning a package holds it and names its bin; scanning that bin places it. Scanning a printer opens what it waits on a person for. Scanning a plate shows the order riding it and offers the reviewer **Send to the reviewer**.

The Pace Board follows an order through Printing, Harvesting, Edging, Mounting, Inspecting and Packaging.

The search bar in the header finds every escalation of an order by `orderId`, including each printer, gantry and station escalation that worked it, of a machine by `serialNumber`, of a plate by `carrierId` and of a bin by `binKey`, newest first.

### An agent packs

Packing is a person's step, and an agent takes it the same way a person does. On the demo site, Claude signs in to the site's MCP endpoint ([remote access and MCP sign-in](docs/provision-machine.md#6-remote-access-and-mcp-sign-in)) and works the `packaging` queue:

1. `find_escalations` with `role: packaging`, `status: pending` lists the boxed orders and the bin each one names.
2. `execute_scan_code` with `12:0:<orderId>` holds the package, exactly as Pat's scanner does.
3. `execute_scan_code` with `13:0:<binKey>`, passing the held package back as `subject`, places it in its bin.

The scans run the rules in `scan-schemes.ts`, so the agent's scan and Pat's scan write the same rows, and the order's workflow wakes the same way for both.

## Code owns the configuration

The roles, forms, list schemas, scan schemes, search, people and workers are owned by code: every boot applies [`src/config/`](src/config/) to the site's database. The machine registry owns the fleets, so a provisioned machine stays across restarts.

## Run the full simulation

One laptop runs the whole floor: the site, a mock of every machine, and seeded orders.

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

### The mock floor

The compose file includes a mock floor ([`mock/`](mock/README.md)) that plays every machine over MQTT: a printer finishes a job in `PRINT_SECONDS`, the gantry a move in `GANTRY_SECONDS` a station a job in `STATION_SECONDS`, and a plate rides `CONVEYOR_SECONDS` between machines (6; the floor takes about ten minutes). `STATION_CAPACITY` lets each station work that many plates at once (1). The stations read each job's files over SMB from the `share` service, and a plate a station takes off the line goes back on upstream `BENCH_SECONDS` later (15), standing in for the reviewer. Each printer's spool lasts `SPOOL_PRINTS` prints (8), then the printer pauses with `07FF-8011` (out of filament) and waits in `print-servicing` for a person to resume it. Each of these raises trouble once: `PRINTER_ALARMS=p1s-02:0300-8008@40`, `GANTRY_REFUSES=1`, `GANTRY_EMPTY_BEDS=1`, `STATION_FAILS=inspect-01:A-1044`, `STATION_PAUSES=mount-01:A-1043`, `STATION_FAULTS=edge-01:A-1045`.

### Orders

Orders come from one of two places.

**Seeded.** `npm run seed:story` starts four orders, `A-1042` to `A-1045`, with the cloud out of the picture:

```bash
docker compose exec app npm run seed:story
```

Each order starts as a `makeGlasses` run with the workflow id `story-<orderId>`, and the brokers, machines and twins take it from there. Four orders share three printers, so one waits in `printing` for the first printer to come back to `idling`. Every order ends in `packaging` with one `bin` open, waiting for Pat. An order that already has a run keeps it, so the script is safe to run again. It runs where the app runs, because the app serves the staged files from `WORK_DIR`.

**From a cloud.** Start the cloud stack (`docker compose up -d --build` in `long-tail-temporal-cloud`), run `npm run site-key` there, and set `CLOUD_API_KEY` and `CLOUD_BOT_ID` in `.env` from its output. The site reaches the cloud at `http://host.docker.internal:3600`, and the intake broker claims each order the cloud advertises. With the cloud away the intake broker logs each pass and the floor runs seeded orders.

### Packing

Every order ends in `packaging`. Scan it into its bin on the **Scan** page as in [Walk an order through](#walk-an-order-through), or let an agent pack over MCP as in [An agent packs](#an-agent-packs).

## Walk an order through

1. Seed the story, or on the cloud dashboard (http://localhost:3600) invoke `eyeglassOrderRequest` with `orderId: A-1042` and approve it until it reaches `manufacturing`.
2. On http://localhost:3700, **Brokers** shows the printing broker's pass with what it matched. **Machines** shows a printer `printing`, then `harvesting` while the gantry is `working`, then `idling` again on a blank plate.
3. The order's need moves through `edging`, `mounting` and `inspecting` as its plate rides the conveyor. Search the order id in the header for every escalation it opened.
4. On **Scan**, scan the package (`12:0:A-1042`), then the bin it names. The package escalation closes and the bin escalation counts one order.
5. The site reports to the cloud. The cloud's `manufacturing` escalation resolves and a `shipping` escalation opens there.

## Stand in for a station

A person can speak for a station. On the dashboard, open Invoke and choose Plate In or Plate Out. Plate In asks for the station and the plate's carrier id, and admits the plate when the order on it has a need at that station. Plate Out asks for the same two fields and an outcome: Passed resolves the need and moves the order on, Failed resolves it as failed with the reason given, and Refused gives the need back to its queue. [`src/floor/plate-request.ts`](src/floor/plate-request.ts) turns the form into the message a station sends.

## Add a machine

Machines join a running site. On the dashboard, open Invoke and choose Provision Machine. The form asks for the fleet and the machine id, then the fields that fleet uses: a printer's position, model and filament, or a station's process and recipe. [`src/floor/machine-request.ts`](src/floor/machine-request.ts) fills in the rest of the definition for each kind. The fleet's gateway takes the machine on at once and its twin starts. A new printer posts a need in `plating`, the gantry sets its plate, and it joins the printers on offer.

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

## Tests

```bash
npm test            # unit, mocked
npm run typecheck
```

The tests mirror the source tree: `tests/unit/workflows/twins/printer/printer-states.test.ts` tests `src/workflows/twins/printer/printer-states.ts`, and `tests/unit/mock/machines/printer.test.ts` tests `mock/machines/printer.ts`.

## Configuration

`.env.example` lists every variable with its local default. `DBOS__VMID` stays the same across restarts so the site recovers its own orders.
