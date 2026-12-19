# long-tail-dbos-onprem

The Acme Eyeglass manufacturer: Long Tail on DBOS, on the factory network. It claims sales orders from a cloud, prints each frame, finishes it on a line, bags every unit of the sales order, and reports the result. The automated line covers and trims each unit on machines; a manual line, when the site runs one, glues, trims and inspects each sales order's frames by hand, as one set in one bag. The cloud cannot tell which line made a sales order.

A customer places a sales order: one or more pairs of glasses, each in a quantity. The cloud reviews each prescription and advertises the sales order to the `manufacturing` role. This site reaches the cloud over outbound HTTPS, claims the sales order as the bot `site-1`, and downloads every item's frame file and prescription at claim time. From there the sales order runs on the factory LAN as a DBOS workflow. It reserves one printer per unit on one line and starts one run per unit. Each unit posts one need at a time: an escalation in the queue of the step it is waiting for. Machines post what they offer the same way. Brokers bind a need to an offer, the machine does the work and resolves the need, and the unit moves to its next step. Accepted units are scanned into the sales order's bag. When the bag is full, the sales order resolves the cloud's wait, and the cloud books the carrier. Work in progress continues through an internet outage and through a restart of the site.

The cloud half lives in [long-tail-temporal-cloud](https://github.com/hotmeshio/long-tail-temporal-cloud). The handoff between the two is told in [The queue is the network edge](https://hotmesh.io/blog/the-queue-is-the-network-edge).

## Learn from this repo

This repo is a working site and a tutorial. Each principle below lives in one place in the code, and each has a post or a doc that teaches it.

| Principle | Where it lives | Read more |
|---|---|---|
| [Every wait is an escalation](#every-wait-is-an-escalation) | [`src/workflows/sales-order/`](src/workflows/sales-order/), [`src/workflows/order/`](src/workflows/order/) | [Reviewer steps in](https://hotmesh.io/blog/reviewer-steps-in), [Concepts](https://hotmesh.io/docs/start/concepts/) |
| [A twin keeps one row open per machine](#a-twin-keeps-one-row-open-per-machine) | [`src/workflows/twins/`](src/workflows/twins/) | [It's Alive: digital twins](https://hotmesh.io/blog/its-alive-introducing-digital-twins), [Machines](https://hotmesh.io/docs/build/machines/) |
| [The codec is the form](#the-codec-is-the-form) | [`src/fleets/`](src/fleets/) | [The codec is the form](https://hotmesh.io/blog/the-codec-is-the-form) |
| [Brokers pair needs with offers](#brokers-pair-needs-with-offers) | [`src/brokers/`](src/brokers/) | [Your queue is a market](https://hotmesh.io/blog/your-queue-is-a-market) |
| [The queue is the network edge](#the-queue-is-the-network-edge) | [`src/brokers/cloud-intake/`](src/brokers/cloud-intake/) | [The queue is the network edge](https://hotmesh.io/blog/the-queue-is-the-network-edge) |
| [People, machines and agents resolve the same rows](#people-machines-and-agents-resolve-the-same-rows) | [`src/config/`](src/config/), [`mock/`](mock/) | [Machines resolve rows too](https://hotmesh.io/blog/machines-resolve-rows-too), [A barcode is an API call](https://hotmesh.io/blog/a-barcode-is-an-api-call) |
| [Code owns the configuration](#code-owns-the-configuration) | [`src/config/`](src/config/), [`src/knowledge/`](src/knowledge/) | [Forms](https://hotmesh.io/docs/reference/forms/) |
| [Two lines, one contract](#two-lines-one-contract) | [`src/workflows/manual/`](src/workflows/manual/) | [The manual line](docs/manual-line.md) |

To read the code in order, start at [`src/README.md`](src/README.md). To run everything on one laptop, go to [Run the full simulation](#run-the-full-simulation).

## The repo

```
src/                         the site: Long Tail on DBOS
  index.ts                   boot: DBOS, Long Tail, brokers, machine gateways
  workflows/                 durable workflows, by what they follow
    sales-order/             one sales order: reserve printers, start a run per unit, collate the bag, report to the cloud
    order/                   automated line: one unit, one need at a time, from its reserved printer to the bag
    manual/                  manual line: one sales order's frames as one set, printed, harvested into one bag, glued, trimmed, inspected
    twins/                   one never-ending workflow per machine: printer, gantry, station
    plates/                  a station asks about a plate, the site answers
    materials/               a station loads a liner of glue, the site answers from its registration
    provisioning/            add a machine to its fleet and start its twin
    trial/                   a floor trial: a sales order on the mock floor with programmed faults, and a suite of them
  activities/                the checkpointed steps the workflows call
    order/                   read the plan, verify and clean the order's files
    escalations/             find, resolve, release and cancel needs; plates
    cloud/                   report the outcome to the cloud
    machines/                add a machine to its fleet
    trials/                  plan and stage a trial, retain its program, read its report
  brokers/                   read the queues, ask a policy, bind
    prioritizing/            reserve printers for sales orders and reprints, all or none on one line (policy: rank-demand)
    printing/                start each unit's print on the printer reserved for it
    gantry/                  the free gantry to the next printer (policy: next-stop)
    cloud-intake/            claim cloud sales orders on a loop, stage their files, start their runs
    conveyor/                mock floor: bring each plate to its station
    crew/                    mock floor: pack, review and service a trial's rows, and work the manual line's sets
  trials/                    the trial program: flavors, the fault catalog, strikes(), the report
  fleets/                    each fleet's commands and codec: printer, gantry, station
  floor/                     the tutorial floor, and the requests a person makes for a machine or a plate
  config/                    roles, forms, scan schemes, search, people, workers, the workflow bot
  services/                  asset server, floor provisioning, stale cleanup, the story sales order
  lib/                       typed clients for the cloud API and the site's own API, DBOS helpers
  modules/                   config (env) and constants
  types/                     the sales order and outcome shapes shared with the cloud
mock/                        the other side of the wire: printers, gantry, stations, conveyor
scripts/                     npm run floor:provision, npm run seed:story, npm run drill
docs/                        machines on the wire, recorded message streams, floor trials, the failover drill, the manual line, provisioning a host
deploy/                      AWS (CDK) and the site machine's services
tests/unit/                  one test file per module, mirroring src/ and mock/
```

Each folder with a README tells its part: [workflows](src/workflows/README.md), [activities](src/activities/README.md), [brokers](src/brokers/README.md), [cloud intake](src/brokers/cloud-intake/README.md), [fleets](src/fleets/README.md), [mock floor](mock/README.md), [floor trials](docs/trials.md), [the failover drill](docs/drill.md), [the manual line](docs/manual-line.md), [knowledge](src/knowledge/README.md).

## Every wait is an escalation

A sales order on this site is a DBOS workflow, [`salesOrderPipeline`](src/workflows/sales-order/sales-order-pipeline.ts). Each physical unit of it is another, [`orderPipeline`](src/workflows/order/order-pipeline.ts). Each posts one wait at a time: an escalation in the queue of the step it is waiting for. Whoever serves that step resolves the escalation, and the workflow wakes with the answer. The machine that serves it, the person who steps in and the agent that packs all end the same row.

| Term | What it is | Example |
|---|---|---|
| Sales order | What the cloud sends: items, each an order and a quantity, and one manufacturing profile | `S-1001`: `A-1042` x2, `A-1043` x1, P1S with PLA |
| Unit | One physical pair of glasses, `<orderId>-<n>` | `A-1042-1`, `A-1042-2`, `A-1043-1` |
| Need | An escalation a unit or a machine posts for work it is waiting for | Unit `A-1042-1` in `trimming`; printer `PRN-001` in `harvesting` |
| Offer | The escalation a machine's twin keeps open while the machine can take work | Printer `PRN-002` in `printer`, state `idling` |
| Twin | A DBOS workflow per machine that keeps one escalation open for the state the machine is in | `printerTwin`, `gantryTwin`, `stationTwin` |
| Broker | A function Long Tail runs when an escalation changes on the queues it reads | `prioritizing`, `printing`, `gantry`, `intake` |
| Reservation | A five-minute claim on idle printers, all or none, on one line | `S-1001` holds `PRN-001` to `PRN-003` on `line-01` |
| Bind | One atomic call that holds the need for the machine and resolves the machine's offer with the job | `lt.escalations.bind` |

### How a sales order moves

These are the steps on the automated line, `line-01`, which takes sales orders with an odd number. Sales orders with an even number go to the manual line, `line-02`: see [Two lines, one contract](#two-lines-one-contract).

1. **Claim.** The intake broker calls `POST /api/escalations/claim-by-facets` on the cloud, one atomic call per pass. One site holds each sales order.
2. **Stage.** The site downloads each item's `frame` and `prescription` through signed links into `WORK_DIR/<escalationId>/`, named `<orderId>-<file>`, and verifies each checksum.
3. **Start.** The `salesOrderPipeline` workflow starts with the cloud escalation id as its workflow id, so each sales order has one run.
4. **Prioritize.** The sales order parks a request in `prioritizing` for its line: `S-1001 needs 3 printers (P1S, PLA) on line-01`. The prioritizing broker serves reprints first, then by priority and age. It claims that many idle printers with the sales order's printer model, filament and nozzle on that line, all or none, for five minutes, and resolves the request with the line and the printers.
5. **One run per unit.** The sales order starts one `orderPipeline` per unit, each with its reserved printer and the line, then opens its bag in `collating`: `S-1001 is collating 3 units`.
6. **Print.** Each unit posts a need in `printing` naming its printer. The printing broker binds it to that printer's idle row. The printer's twin puts the frame file on the printer's SD card over FTPS, the gateway sends Bambu's `print.project_file`, and the printer reports its progress in `push_status`.
7. **Harvest and plate.** The printer's twin posts a need in `harvesting`. The gantry broker binds it to the free gantry, and the gateway sends the gantry one action, `schedule_gantry` with `action_type: unload` and `allow_swap: true`. The gantry takes the printed plate off into its nest (`product_unload`), seats a blank one in the same visit and reads it (`product_placed`), and is free for the next action; the printed plates leave the nest for the outfeed together, when it is full or idle (`product_exit`). The harvest ends when its plate leaves the nest: until then the printer reads `harvesting`. At the plate's exit the printer's need resolves, the printer idles on the blank one, and the unit's `printing` need resolves with the plate the gantry read, so its first station's need is parked. The sixth harvest in a row finds no blank left and leaves its bed bare; a printer with a bare bed posts a need in `plating`, served with `action_type: load` ([The gantry moves a plate](docs/machines.md#the-gantry-moves-a-plate)).
8. **Cover, then trim.** Once the plate is harvested, the unit parks a need at the first station of the line's route, `covering`, that names its plate. The covering station scans the plate in (`product_entry_scan` with its `carrier_id`), and the `plateIn` workflow claims the parked need by `carrierId` and answers with the job (`process_job_create`). Every message the station sends after that is kept on the need, and the plate's exit resolves it. The stations speak the line spec ([Machines on the wire](docs/machines.md#a-station-works-a-carrier)). Trimming runs the same way, next on the route ([The line's route](docs/machines.md#the-lines-route)).
9. **Final inspection.** The unit waits in `packaging`: `A-1042-1 needs packing into S-1001`. A packer accepts it by scanning the unit, then the sales order's bag; the one scan adds the unit to the bag and ends its wait, and the unit's run ends. A packer rejects it with the packaging form, naming a reason and where it goes back to.
10. **Report.** When every unit is in the bag, the sales order resolves the cloud escalation by signal key (`manufacturing-<salesOrderId>`) with a `ManufacturingOutcome` that lists the units. While the cloud is out of reach it retries with capped backoff for as long as it takes. Only the sales order reports.
11. **Clean up.** The sales order's work directory is removed.

[`src/workflows/README.md`](src/workflows/README.md) lists every workflow, what it waits on and who ends the wait.

### When something goes wrong

| Situation | What the site does |
|---|---|
| Its line has too few idle printers | The request waits in `prioritizing`; smaller requests behind it are served meanwhile. A sales order never takes printers from the other line |
| A print fails | The unit goes to `automated-reviewing`; print again asks `prioritizing` for one printer on its line, as a reprint served ahead of first prints |
| A reserved printer does not come free within five minutes | The printing broker ends the unit's need as `unreserved`, and the unit asks `prioritizing` again |
| A print job never reaches the printer | Once the printer says it does not hold the job, the twin ends the unit's need as `unreserved`, so the unit asks `prioritizing` again as the same attempt, and the printer idles on its plate. A printer that refused the job, or misses two in a row, goes to `print-servicing` with the code (`dispatch-refused`, `no-reply`). A printer whose state is unknown keeps the print until it reports or the print timeout ends it, since it may still be printing |
| Final inspection rejects a unit | The unit goes to `automated-reviewing`, whose form starts at the step the packer suggests |
| A station fails the plate | The unit goes to `automated-reviewing`, who chooses the next step: print again, a station, or final inspection |
| The reviewer cancels a unit's need | The unit's workflow wakes and posts the unit in `automated-reviewing`; the reviewer chooses a station and submits, the unit parks that station's need, and the reviewer sets the plate on the conveyor |
| The reviewer cancels a printer's `harvesting` need | The unit on the plate goes to `automated-reviewing` and the printer to `print-servicing` with `code: harvest-cancelled` |
| A station faults while holding a plate | Its twin ends the need as lost, the unit goes to `automated-reviewing`, and the station waits in `station-servicing` for a person to sign it back; its plates wait on the conveyor meanwhile |
| A station aborts a job or a plate is taken off by hand | The station gives the need back to its queue, and the conveyor brings the plate round again |
| A printer raises an alarm or runs out of filament | Its twin moves to `print-servicing` with the alarm code; a person signs the machine back |
| The gantry cannot move | Its twin moves to `gantry-servicing`; a person works the `harvesting` and `plating` needs meanwhile |
| The gantry finds no part on the bed | The printer printed on the plate's underside or not at all, so the print is scrap: the unit's `printing` need fails with `code: no-part-on-bed` and the unit goes to `automated-reviewing`, the printer to `print-servicing` with that code, and the gantry goes back to `waiting` |
| The gantry jams after it picked the plate | The bed is bare and the plate's state unknown: the unit's `printing` need is lost and the unit goes to `automated-reviewing`, the gantry to `gantry-servicing` with the alarm's code, and the printer to `plating` for a blank |
| The gantry reads a different plate at pick | The plate it read is the truth: the unit continues under it and its `printing` need keeps `expectedCarrierId` |
| The gantry rejects an action | Nothing moved: the need is posted again and the gantry's twin moves to `gantry-servicing` with the reason code, so the same job is not sent again until a person signs it back |
| The gantry or the site restarts with plates in the nest | The twin asks the gantry for its state and reconciles the site's record of the nest; a gantry that forgot its plates is told them, so each exit names its unit |
| A printer or the gantry drops off the network | Its twin moves to `offline`, holds its plate and takes no work; it returns to work by itself when the machine is seen again, and moves to servicing with `code: offline` after `MACHINE_OFFLINE_GRACE` (one hour) |
| A twin's run fails | The site cancels the escalations that run left open and starts a new twin from the machine's definition, in the machine's first state; a machine whose twin fails again within five minutes waits for a person to provision it |
| A plate reaches a station ahead of its unit's need | `plateIn` asks again for twenty seconds, then answers the station |
| A unit is scanned before its bag is open | The scan answers "No open bag" and the unit stays in `packaging` |
| The bag is still short when `collating` expires (14 days) | The cloud hears `completed: false` with the units bagged so far |
| The cloud is out of reach during intake | The pass is logged and the next one tries again |
| The cloud is out of reach during the report | The report step retries until it lands |
| The site restarts mid-order | DBOS resumes each run from its last completed step |
| The cloud stopped waiting (expired or cancelled) | A `shift-lead` escalation records that the sales order closed without a report |

## A twin keeps one row open per machine

Every machine has a twin: a DBOS workflow in [`src/workflows/twins/`](src/workflows/twins/) that keeps one escalation open for the state the machine is in. The fleet's gateway hears the machine over MQTT and wakes the twin when the state ends. Every escalation carries the machine's `serialNumber`, so a machine's history is one facet search.

The tutorial floor ([`src/floor/tutorial-floor.ts`](src/floor/tutorial-floor.ts)) is `line-01`: printers in a row, a gantry over them and two stations on a conveyor, covering then trimming. With `LINES=line-01,line-02` it adds `line-02`, as many more printers whose frames people harvest by hand, and sales orders go to either line; with `line-01` alone, which compose sets, every sales order goes to `line-01`. `PRINTERS_PER_LINE` sets how many printers each line holds, four by default; the rows below are the default floor. A real site or a simulator declares its own floor in a file instead: `SITE_FLOOR=file` and `SITE_FLOOR_FILE` ([`floors/`](floors/README.md)). Each kind of machine is a fleet, and every machine names the line it serves and the cell it works in: the automated printers and the gantry in `print`, the stations in `finishing`, the manual printers in `manual-print`. The start config seeds the four fleets in the order a unit meets them (`stage`), with their governors and the tags their rows carry from the registry ([`src/fleets/index.ts`](src/fleets/index.ts)). A machine moves to another line or cell when it is signed back from servicing ([a machine's settings](docs/machines.md#a-machines-settings)).

| Fleet | Machines | Twin |
|---|---|---|
| `printer` | `p1s-01` to `p1s-04` (`PRN-001` to `PRN-004`) on `line-01`; `p1s-05` to `p1s-08` (`PRN-005` to `PRN-008`) on `line-02` when the site runs it | `printerTwin` |
| `gantry` | `gantry-01`, named on the wire by its UUID | `gantryTwin` |
| `coverer`, `trimmer` | `cover-01`, `trim-01`, each named on the wire by its UUID | `stationTwin` |

| Printer state | Ends when |
|---|---|
| `plating` | The gantry or a person sets a blank plate. A manual line printer prints on its own bed and never plates |
| `idling` | The printing broker binds the unit it is reserved for, or the printer goes offline |
| `printing` | The job finishes or stops |
| `harvesting` | The gantry or a person lifts the plate off. A manual line printer holds its frame until the harvester has picked its set, then idles on its own bed or goes for repair |
| `print-servicing` | A person signs the machine back, with its line, cell and settings as they are now |
| `offline` | The printer is seen again and idles on the plate it held, or the grace period runs out and it moves to `print-servicing` |

Each state is a pure function in a `*-states.ts` file beside its twin (for example [`printer-states.ts`](src/workflows/twins/printer/printer-states.ts)), so the whole state machine reads and tests without DBOS.

The **Machines** page reads these escalations: each machine's state, what it is working on, and its history, newest first. At start the site retires every fleet, floor role and machine account that its code no longer declares, and seats each person on the queues declared for them, so the Machines page, the Pace Board and the user list show the current floor.

A twin that ends in an error is restarted by the site ([`src/workflows/twins/twin-restart.ts`](src/workflows/twins/twin-restart.ts)). The new twin takes the next generation of the machine's workflow id and begins as a newly provisioned machine does: a printer asks for a plate in `plating`. The site logs `site.twin.failed` with the error and `site.twin.restarted` with the new workflow id.

## The codec is the form

A form translates an escalation for a person. A codec translates the same escalation for a machine. Each fleet has a codec in [`src/fleets/`](src/fleets/) that names the commands its machines take and the messages they send. The dashboard builds each command form from the same declaration, and the gateway checks a command's args against it before it sends.

A fleet is declared when its first machine is provisioned, and its gateway is the bridge between the MQTT broker and Long Tail. Each fleet's machines act as the fleet's one account, `line-controller-{site}-{fleet}`; an escalation names its machine in `serialNumber`.

[`src/fleets/README.md`](src/fleets/README.md) walks each codec. [Machines on the wire](docs/machines.md) lists the MQTT topics, the commands sent by hand, and the full message stream of each machine's lifecycle.

## Brokers pair needs with offers

The site runs four brokers ([`src/brokers/`](src/brokers/)). Each reads the queues, decides, and claims, binds or resolves. Each policy is a pure function beside its broker.

| Broker | Wakes on | What it does | Policy |
|---|---|---|---|
| `prioritizing` | `prioritizing`, `printer` | Reserves printers for sales orders and reprints: claims the idle printers a request asks for, all or none, on one line, for five minutes, and resolves the request with them | Reprints first, then priority, then age; a request that does not fit is skipped ([`rank-demand.ts`](src/brokers/prioritizing/rank-demand.ts)) |
| `printing` | `printing`, `printer` | Binds each unit's print to the printer reserved for it, and ends a need whose printer did not come free in time as `unreserved` | None: the reservation decided |
| `gantry` | `harvesting`, `plating`, `gantry` | Sends the free gantry to one printer | It heads for the printer waiting longest and serves the nearest printer on the way ([`next-stop.ts`](src/brokers/gantry/next-stop.ts)) |
| `intake` | Every 15 seconds | Claims this site's sales orders from the cloud, stages their files and starts a run for each | One atomic claim per pass |

The prioritizing and printing brokers act as the printer fleet's account, `line-controller-{site}-printer`, the account its gateway uses. A printer's reservation and its print are held by one account, so the gateway still ends a reserved printer's row when it raises an alarm or goes offline.

The **Brokers** page on the dashboard lists each broker with its last pass and its counts.

## The queue is the network edge

The site makes every connection. The intake broker ([`src/brokers/cloud-intake/`](src/brokers/cloud-intake/)) reaches out to the cloud every 15 seconds over HTTPS, claims the sales orders advertised to `manufacturing` in one atomic call, stages their files, and starts one `salesOrderPipeline` run per sales order, with the cloud escalation id as the workflow id. The sales order resolves the cloud's wait by signal key once its bag is collated. While the link is down, the floor keeps working and the report retries until it lands.

[`src/brokers/cloud-intake/README.md`](src/brokers/cloud-intake/README.md) walks one pass.

## People, machines and agents resolve the same rows

A machine resolves a need over MQTT through its fleet's gateway. A person resolves the same need from the dashboard, a form or a scan. An agent resolves it over MCP. The unit's workflow wakes the same way for each.

### Roles and queues

Each role owns its form and list schema. The workflow bot `dbos-workflows` opens the sales orders' and units' escalations.

| Role | An escalation is | Ended by |
|---|---|---|
| `printer` | A printer's current state: `plating`, `idling`, `printing`, `harvesting`, `print-servicing` or `offline` | The printing broker, the printer over MQTT, or the gantry |
| `gantry` | The gantry's current state: `waiting`, `working`, `gantry-servicing` or `offline`, and its one action at a time | The gantry broker, or the gantry over the line spec |
| `station` | A station's current state: `running`, `servicing` (paused on an alarm that clears), `station-servicing` or `offline` | The station over MQTT, or a person in `station-servicing` |
| `prioritizing` | A sales order's request for one printer per unit, or a unit's request for one printer on its line | The prioritizing broker, with the line and the printers |
| `printing` | A unit that needs its frame printed on its reserved printer | The printer that printed it |
| `covering`, `trimming` | A unit whose plate waits for that station | The station that worked the plate |
| `automated-reviewing` | A unit on the automated line that stopped, or that the reviewer stopped | Olive or Lee, with the next step |
| `harvesting` | Automated: a printer whose printed plate waits to be lifted off, with the unit it printed. Manual: one set, once every frame has printed | The gantry, Uma or Olive; Hana on the manual line |
| `hand-gluing`, `hand-trimming`, `hand-inspecting` | Manual line: one set at that station, worked as one bag | Gus, Tia, Quinn, or Olive |
| `manual-reviewing` | A set on the manual line that stopped | Olive or Lee, with the next step |
| `plating` | A printer that needs a blank plate | The gantry, or Uma |
| `print-servicing`, `gantry-servicing`, `station-servicing` | A machine a person looks at | Sam, signing the machine back; Hana for the manual line's printers |
| `packaging` | One unit at final inspection | Pat: a scan into the bag accepts it, the form rejects it |
| `collating` | One sales order's bag | The last unit scanned into it |
| `shift-lead` | A sales order the cloud stopped waiting for | Lee, with an acknowledgement |

Every row's description is a short sentence that leads with the id a person scans for. A need reads as who needs what: `A-1042-1 needs trimming`, `S-1001 needs 3 printers (P1S, PLA) on line-01`, `PRN-001 needs plating`, `S-1002 needs hand-gluing: 3 frames`. A machine's row reads as its state: `PRN-001 is printing A-1042-1`, `gantry-01 is waiting`, `trim-01 is running`. Commands read as the move: `gantry-01 swaps the plate on PRN-001 for A-1042-1`.

The site creates one member per human queue at startup ([`src/config/people.ts`](src/config/people.ts)): Uma (plates), Sam (servicing), Olive (reviewer), Pat (packer) and Lee (shift lead), and for the manual line Hana (manual harvesting), Gus (gluer), Tia (trimmer) and Quinn (quality inspector). Set `PEOPLE_PASSWORD` and they can sign in.

`print-servicing` serves both lines, and its list view carries a **Line** column so a person sees which line each row belongs to. Every other queue belongs to one line: `harvesting` is the automated line's plate stop, and the manual line harvests in `batch-harvesting` and `print-harvesting`.

### The reviewer steps in

Olive is the reviewer for both lines. Olive works `automated-reviewing` and `manual-reviewing`, and holds a seat on every queue a machine works (`printing`, `plating`, `harvesting`, `covering`, `trimming`) and every manual station, so the reviewer can step in on any unit or set at any step. A unit never goes back on its own: cancel is the reviewer's way to bring it to their own queue, and the unit moves on from there. On the automated line:

1. Before a station scans the plate in, the reviewer scans it (`22:0:<carrierId>`) and chooses **Send to automated reviewing**, or cancels the unit's need from its queue.
2. The unit's workflow wakes and posts the unit in `automated-reviewing`.
3. The reviewer works the plate by hand, opens the unit there and chooses the next state: print again, covering, trimming, or final inspection. The choices come from the route the unit's order pinned. For a station they submit, then set the plate on the conveyor, and the station scans it in when it arrives. Every unit of a sales order is made, so a unit the reviewer would scrap is printed again.
4. The workflow parks a need for that state, as if nothing happened. The station scans the plate in when it arrives, and from the scan on the plate is the station's.

### Scans

Scan schemes ([`src/config/scan-schemes.ts`](src/config/scan-schemes.ts)): `11` badge, `12` unit (`12:0:A-1042-1`), `14` bag (`14:0:S-1001`), `21` printer (`21:1:PRN-001`), `22` plate. Scanning a unit at final inspection holds it and names its bag; scanning that bag puts the unit in it. A wrong bag is refused with the right one named, a bag that is not open yet is refused, and a unit already in the bag is harmless. Scanning a printer opens what it waits on a person for. Scanning a plate shows the unit riding it and offers the reviewer **Send to automated reviewing**. On the manual line, scanning a set's bag under a badge claims and opens the set's row wherever it waits; the bag label prints from the bag scheme.

The Pace Board follows a unit through Prioritizing, Printing, Harvesting, Covering, Trimming and Packaging, then its sales order through Collating; a manual set goes from Batch harvesting through Hand gluing, Hand trimming and Hand inspecting. Each line's reviewing comes last: a unit or set reaches it from any step.

The search bar in the header finds every escalation of a unit by `unitId`, of an order by `orderId` and of a sales order by `salesOrderId`, including each printer, gantry and station escalation that worked it, of a machine by `serialNumber` and of a plate by `carrierId`, newest first.

### An agent packs

Packing is a person's step, and an agent takes it the same way a person does. On the demo site, Claude signs in to the site's MCP endpoint ([remote access and MCP sign-in](docs/provision-machine.md#6-remote-access-and-mcp-sign-in)) and works the `packaging` queue:

1. `find_escalations` with `role: packaging`, `status: pending` lists the units at final inspection and the bag each one goes in.
2. `execute_scan_code` with `12:0:<unitId>` holds the unit, exactly as Pat's scanner does.
3. `execute_scan_code` with `14:0:<salesOrderId>`, passing the held unit back as `subject`, puts it in its bag.

The scans run the rules in `scan-schemes.ts`, so the agent's scan and Pat's scan write the same rows, and the unit's workflow wakes the same way for both.

## Code owns the configuration

The roles, forms, list schemas, scan schemes, search, people, workers and the domain dictionary are owned by code: every boot applies [`src/config/`](src/config/) to the site's database. The dictionary ([`src/config/domain.ts`](src/config/domain.ts)) gives MCP clients the floor's words, which rows are which, and runbooks such as moving a printer, in the server's instructions and through `get_domain_context`. The machine registry owns the fleets, so a provisioned machine stays across restarts.

Every list a form offers, and every list a workflow decides by, is a lookup declared in [`src/knowledge/`](src/knowledge/): the routes, each step's checklist, the reasons a person picks, and the catalog of add-ons an order may carry. Startup publishes each one as a versioned knowledge entry. A run pins the editions it reads, and its rows carry refs to them, so a form shows the list its work was done against. A list built from a row's own order, such as the add-on checks a station needs for one set, is written onto the row when it opens. [`src/knowledge/README.md`](src/knowledge/README.md) shows where each kind of list belongs.

## Two lines, one contract

The manual line is the same site with a different floor. A sales order with an even number reserves printers on `line-02`, and its `salesOrderPipeline` starts one [`manualOrder`](src/workflows/manual/manual-order.ts) run for the whole sales order instead of one `orderPipeline` per unit. Each frame prints through the same `printing` need and the same broker as the automated line. When every frame has printed, one `harvesting` row asks a person to pick them all into one bag, whose label prints by the printers. The bag then rides `gluing`, `trimming` and `quality-inspecting` as one set, and any station can send the whole set back. A failed frame prints again while the bag waits by printing. When quality inspecting passes the set, the sales order reports the same outcome the automated line reports, so the cloud cannot tell the lines apart.

[The manual line](docs/manual-line.md) walks one sales order through, with its forms, its versioned checklists, the bag label and its floor trials.

## Run the full simulation

One laptop runs the whole floor: the site, a mock of every machine, and a seeded sales order.

Start the site; with no `.env`, compose supplies every default:

```bash
docker compose up -d --build
```

To run the site against a printer-farm simulator instead of the mocks, see [Floor files](floors/README.md#from-a-simulator).

With `SITE_FLOOR=tutorial`, the compose default, the site provisions the tutorial floor at start: it runs the `provisionMachine` workflow once per machine, one at a time, before it takes its first sales order. Each run adds the machine to its fleet and starts its twin; a machine already on the floor keeps its twin. `npm run floor:provision` does the same against a running site.

| Service | Address | Override |
|---|---|---|
| Site dashboard and API | http://localhost:3700 (superadmin / l0ngt@1l) | `APP_PORT` |
| Asset server | http://localhost:3701 | `ASSET_HOST_PORT` |
| Postgres | localhost:5437 | `POSTGRES_HOST_PORT` |
| NATS | localhost:4822 | `NATS_HOST_PORT` |
| MQTT | localhost:1893 | `MQTT_HOST_PORT` |

### The mock floor

The compose file includes a mock floor ([`mock/`](mock/README.md)) that plays every machine over MQTT: a printer finishes a job in `PRINT_SECONDS` (120), the gantry an action in `GANTRY_SECONDS`, and a station a job in `STATION_SECONDS`. `STATION_CAPACITY` lets each station work that many plates at once (1). The stations read each job's files over SMB from the `share` service. The site's `conveyor` broker plays the conveyor: once a station need has waited unclaimed `CONVEYOR_MIN_AGE_SECONDS` (30), it tells that station's mock the plate is at its entry, and the station scans it in. A cloud order runs clean on the mock floor.

### Floor trials

A floor trial runs one sales order on the mock floor with the faults its flavor programs: golden path, a reprint, a plate sent back from trimming to covering, printer, gantry, station or packer trouble, custom rates, or chaos, and on the manual line its golden path, a frame failed at harvest, or a set sent back from quality inspecting. The mock machines read the trial's program and send the fault's messages themselves; the `packing`, `reviewing`, `servicing` and `manual` brokers stand in for the people on the trial's rows. Every fault strikes only on a unit's first tries, so every trial ends with the bag closed, and the trial returns each unit's path. On the dashboard, invoke **floorTrial** or **floorTrialSuite**; over MCP, `invoke_workflow` with `{ "flavor": "custom", "printerRate": 50, "packagingRate": 25 }`. See [Floor trials](docs/trials.md).

### Sales orders

Sales orders come from one of two places.

**Seeded.** `npm run seed:story` starts two sales orders with the cloud out of the picture, one per line: `S-1001` on the automated line (`A-1042` in a quantity of 2 and `A-1043` in a quantity of 1) and `S-1002` on the manual line (`A-1040` twice and `A-1041` once). Each is three units on three printers.

```bash
docker compose exec app npm run seed:story
docker compose exec app npm run seed:story -- S-2001 2   # one more sales order: two units of A-2001
```

Each sales order starts as a `salesOrderPipeline` run with the workflow id `story-<salesOrderId>`, and the brokers, machines and twins take it from there. Every unit of `S-1001` ends in `packaging` with the bag open in `collating`, waiting for Pat. `S-1002` waits in `batch-harvesting` for Hana once its three frames have printed, each frame on its own row in `print-harvesting`. A sales order that already has a run keeps it, so the script is safe to run again. It runs where the app runs, because the app serves the staged files from `WORK_DIR`.

**From a cloud.** Start the cloud stack (`docker compose up -d --build` in `long-tail-temporal-cloud`), run `npm run site-key` there, and set `CLOUD_API_KEY` and `CLOUD_BOT_ID` in `.env` from its output. The site reaches the cloud at `http://host.docker.internal:3600`, and the intake broker claims each sales order the cloud advertises. With the cloud away the intake broker logs each pass and the floor runs the seeded sales order.

### Packing

Every unit on the automated line ends in `packaging`. Scan it into its bag on the **Scan** page as in [Walk a sales order through](#walk-a-sales-order-through), or let an agent pack over MCP as in [An agent packs](#an-agent-packs).

## Walk a sales order through

1. Seed the story, or on the cloud dashboard (http://localhost:3600) invoke `salesOrderRequest` with `salesOrderId: S-1001` and two items, and approve them until the sales order reaches `manufacturing`.
2. On http://localhost:3700, `prioritizing` shows `S-1001 needs 3 printers (P1S, PLA) on line-01` until the prioritizing broker reserves them. **Brokers** shows its pass. **Machines** shows each printer `printing`, then `harvesting` while the gantry is `working`, then `idling` again on a blank plate.
3. Each unit's need moves through `covering` and `trimming` as its plate rides the conveyor. Search `S-1001` in the header for every escalation of the sales order.
4. On **Scan**, scan a unit (`12:0:A-1042-1`), then its bag (`14:0:S-1001`). The unit's row closes and the bag counts one unit. To reject a unit instead, open its `packaging` row, give a reason and suggest a step; the unit goes to automated reviewing.
5. When the third unit is in the bag, the site reports to the cloud. The cloud's `manufacturing` escalation resolves and a `shipping` escalation opens there.

To walk a set down the manual line, follow `S-1002`: [The manual line](docs/manual-line.md#one-sales-order-step-by-step).

## Stand in for a station

A person can speak for a station. On the dashboard, open Invoke and choose Plate In or Plate Out. Plate In asks for the station and the plate's carrier id, and admits the plate when the unit on it has a need at that station. Plate Out asks for the same two fields and an outcome: Passed resolves the need and moves the unit on, Failed resolves it as failed with the reason given, and Refused gives the need back to its queue. [`src/floor/plate-request.ts`](src/floor/plate-request.ts) turns the form into the message a station sends.

## Add a machine

Machines join a running site through one workflow, `provisionMachine`. Each fleet names it as its `provision` ([`src/fleets/index.ts`](src/fleets/index.ts)), so the fleet's page on the dashboard shows **Provision a machine**, which opens Invoke on Provision Machine with the fleet filled in. The form asks for the fleet and the machine id, the line it serves, then the fields that fleet uses: a printer's position, model and filament, or a station's recipe; a station works its fleet's process. A machine serves `line-01`, and a printer carries a 0.4 mm nozzle, unless its definition says otherwise. [`src/floor/machine-request.ts`](src/floor/machine-request.ts) fills in the rest of the definition for each kind. The fleet's gateway takes the machine on at once and its twin starts. A new printer posts a need in `plating`, the gantry sets its plate, and it joins the printers on offer.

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

The site runs on a machine on the factory LAN, registered with AWS through ECS Anywhere. Postgres and NATS run as services on the machine and start with or without internet; the app runs as an ECS service, so a version tag pushed to GitHub builds the image and updates the machine. Backups go to S3, logs to CloudWatch, and an alarm fires when the machine has been silent for three hours.

[deploy/README.md](deploy/README.md) covers the stacks, the secrets and the first deploy. [docs/provision-machine.md](docs/provision-machine.md) takes a fresh Ubuntu host, or a Linux VM on a Mac, to a running site.

## Tests

```bash
npm test            # unit, mocked
npm run typecheck
```

The tests mirror the source tree: `tests/unit/workflows/twins/printer/printer-states.test.ts` tests `src/workflows/twins/printer/printer-states.ts`, and `tests/unit/mock/machines/printer.test.ts` tests `mock/machines/printer.ts`.

## Configuration

`.env.example` lists every variable with its local default, and sets the simulator floor ([Floor files](floors/README.md#from-a-simulator)). Each node runs as its own DBOS executor, `<SITE_ID>-<NODE_ID>`: the same across its restarts, so it recovers its own runs, and a live node takes over the runs of a node that has stopped ([long-tail-dbos](https://github.com/hotmeshio/long-tail-dbos#run-it-on-more-than-one-node)). `LINES` lists the site's manufacturing lines (`line-01,line-02` in compose). `LABEL_PRINTER` names the label printer by the manual line's printers as `host:port`; unset, bag labels are written to the log.
