# Workflows

Every workflow here is a DBOS workflow, registered under a name from `WORKFLOW` in [`modules/constants.ts`](../modules/constants.ts). Each one waits by opening an escalation with `conditional()` from `@hotmeshio/long-tail-dbos`, and wakes when someone resolves it: a machine through its fleet's gateway, a broker's bind, a person on the dashboard, or an agent over MCP. A restart of the site resumes each run from its last completed step.

| Folder | Workflow | Registered as | Waits on | Ended by |
|---|---|---|---|---|
| [`sales-order/`](sales-order/) | `salesOrderPipeline` | `salesOrderPipeline` | Its request in `prioritizing` for its line; on the automated line its bag in `collating`, on the manual line its `manualOrder` run | The prioritizing broker, then the last unit scanned into the bag, or the set passing quality inspecting |
| [`order/`](order/) | `orderPipeline` | `orderPipeline` | Automated line. One wait at a time in `printing`, `edging`, `mounting`, `inspecting`, `packaging`, a `prioritizing` request before a later print, and an `automated-reviewing` row when one is needed | The brokers, the printer, the station, the reviewer, the packer |
| [`manual/`](manual/) | `manualOrder` | `manualOrder` | Manual line, one per sales order. Its frames' prints, then one wait at a time for the whole set: the harvest's start and walk in `batch-harvesting`, then `gluing`, `trimming`, `quality-inspecting`, and `manual-reviewing` when the set stops | The harvester, each station's person, the reviewer |
| | `framePrint` | `manualPrint` | One frame's `printing` need, and a `prioritizing` request before a reprint | The printing broker and the printer |
| [`twins/printer/`](twins/printer/) | `printerTwin` | `printerTwin` | Its state in `printer`, plus `plating` and `harvesting` needs it posts; a manual line printer holds its printed frame in `printer` instead | The printing broker, the printer over MQTT, the gantry, a person, the set's harvest |
| [`twins/gantry/`](twins/gantry/) | `gantryTwin` | `gantryTwin` | Its state in `gantry`, and while working, its action's handoff and watch | The gantry broker, the gantry over the line spec, a person |
| [`twins/station/`](twins/station/) | `stationTwin` | `stationTwin` | Its state in `station`, and `station-servicing` after a critical alarm | The station over MQTT, a person |
| [`plates/`](plates/) | `plateIn` | `plateIn` | Nothing: it answers a station's entry scan by claiming the carrier's need | |
| | `plateNote` | `plateNote` | Nothing: a person keeps a note from a station on the carrier's need | |
| | `plateOut` | `plateOut` | Nothing: it keeps a station's end or exit on the carrier's need and settles the need | |
| [`materials/`](materials/) | `materialIn` | `materialIn` | Nothing: it answers a liner of glue scanned into a station's bay from the liner's registration | |
| | `materialOut` | `materialOut` | Nothing: it clears the bay a liner left | |
| | `registerLiner` | `registerLiner` | Nothing: the glue prep station registers a liner with its batch and expiry | |
| [`provisioning/`](provisioning/) | `provisionMachine` | `provisionMachine` | Nothing: it adds the machine to its fleet and starts its twin | |
| [`trial/`](trial/) | `floorTrial` | `floorTrial` | Its row in `trials`, holding the program | Its sales order's outcome |
| | `floorTrialSuite` | `floorTrialSuite` | Each flavor's `floorTrial` | The last trial's report |

## The sales order

[`sales-order-pipeline.ts`](sales-order/sales-order-pipeline.ts) reads like the sales order's life: plan, verify every item's files, reserve one printer per unit on the sales order's line, make every unit, report, clean up. An odd sales order number goes to the automated line and an even one to the manual line ([`lineOfSalesOrder`](../modules/manual-line.ts)); a trial names its line. On the automated line the sales order starts one `orderPipeline` per unit and collates the bag; each unit's run id is the sales order's run id and the unit id, so a replay starts each unit once. On the manual line it starts one `manualOrder` run and waits for it ([The manual line](../../docs/manual-line.md)). Both report the same outcome. The request reads `S-1001 needs 3 printers (P1S, PLA) on line-01`; [`demand.ts`](demand.ts) opens it, for the sales order and for a unit that needs a printer again. The bag reads `S-1001 is collating 3 units` and counts each unit once. [`report.ts`](sales-order/report.ts) resolves the cloud's wait by signal key once the bag is full, and retries while the cloud is out of reach. Only the sales order reports to the cloud.

## The unit

[`order-pipeline.ts`](order/order-pipeline.ts) makes one unit, `<orderId>-<n>`: it starts on the printer its sales order reserved and posts waits until it is scanned into the bag. The decisions sit in [`order-states.ts`](order/order-states.ts) as pure functions (`firstOrderState`, `nextOrderState`), so the unit's state machine reads and tests on its own.

```mermaid
stateDiagram-v2
  state "automated-reviewing" as automated_reviewing
  [*] --> printing: on its reserved printer
  printing --> edging: printed and harvested
  printing --> prioritizing: reservation lapsed
  prioritizing --> printing: one printer on its line
  edging --> mounting: passed
  mounting --> inspecting: passed
  inspecting --> packaging: passed
  edging --> automated_reviewing: failed, lost, cancelled or expired
  mounting --> automated_reviewing: failed, lost, cancelled or expired
  inspecting --> automated_reviewing: failed, lost, cancelled or expired
  printing --> automated_reviewing: failed, lost, cancelled or expired
  packaging --> bagged: scanned into the bag
  packaging --> automated_reviewing: rejected, a step suggested
  automated_reviewing --> prioritizing: print again
  automated_reviewing --> edging: a station, the plate on the conveyor
  automated_reviewing --> packaging: final inspection
  bagged --> [*]
```

A unit is accepted only by the bag scan: scanning the unit, then the bag, adds the unit to the sales order's bag and ends the unit's `packaging` wait in one statement. The packaging form rejects a unit with a reason and a suggested step. Only the reviewer changes a unit's direction: every failure, loss and rejection parks an `automated-reviewing` row, and the unit waits there until a person chooses its next step.

## The twins

A twin is a workflow that never ends. It keeps one escalation open for the state its machine is in, and wakes once when the state ends:

- `printer-twin.ts`, `gantry-twin.ts`, `station-twin.ts` each hold one `await…` function per state (`awaitPlate`, `awaitOrder`, `awaitPrint`, `awaitHarvest`, …).
- `printer-states.ts`, `gantry-states.ts`, `station-states.ts` hold the transitions as pure functions.
- [`twin-watch.ts`](twins/twin-watch.ts) names what a watch listens for: an alarm, the machine going offline, the machine coming back.
- [`twin-runs.ts`](twins/twin-runs.ts) finds the run that speaks for a machine. Each run hands on to its next generation (`twin-<machineId>-g<n>`) after `TWIN_STATES_PER_RUN` states.
- [`twin-restart.ts`](twins/twin-restart.ts) restarts a twin whose run ended in an error.

A twin waiting for work is an offer: the printer in `idling` and the gantry in `waiting`. A broker's bind resolves the offer with the job, and the twin wakes with it.

The gantry's twin, bound to a printer, parks one action as a handoff ([`gantry-move.ts`](twins/gantry/gantry-move.ts)): the gateway sends it as `schedule_gantry`. The twin watches that action's reports, the plate taken off in `product_unload` and the blank seated in `product_placed` (or a bare bed when the nest has no blank), one action at a time; the action closes there and the gantry takes its next stop. The harvest does not: the printed plate waits in the gantry's nest, so the gantry holds the printer's need, with the plates it read, until the plate's `product_exit` resolves it ([`settle.ts`](../activities/gantry/settle.ts)). The printer stays in `harvesting` until then, and the unit continues under the plate the gantry read. The site keeps a record of the nest (`gantry-nests`) from those reports. When the twin starts, and when the gantry comes back online, it asks the gantry for its state and reconciles that record, restoring the nest to a gantry that forgot it; a move its watch heard nothing of is settled by the gantry's word.

A printer's twin, bound to a unit, puts the frame file on the printer's SD card over FTPS (`stageOnPrinter`), parks the print job the gateway sends as Bambu's `print.project_file`, and watches that job until the printer finishes, gives up, or pauses with an error. A paused print waits in `print-servicing`: the person resumes it on the same printer, or says it cannot be saved and the unit goes to automated reviewing. Each row the twin waits on carries the printer form ([`printer-form.ts`](twins/printer/printer-form.ts)) in its envelope, so a person can send the printer home or pause its print with a reason (see [docs/machines.md](../../docs/machines.md#a-person-steps-in-on-a-printer)). The file comes off the card after the harvest (`clearFromPrinter`).

## Plates

A station asks before it works. Its entry scan reaches the site as a request (see [`fleets/station/spec/`](../fleets/station/spec/)). The unit has parked its need for that station long before the carrier arrives. [`plateIn`](plates/plate-in.ts) finds that need by `carrierId`, claims it for the station, keeps the scan and the job on it, and answers with the job (`process_job_create`). It asks again for twenty seconds when a carrier arrives ahead of its unit's need, then sends a `BYPASS` job. The station's accepted ack and its start stay on the line, so each visit writes three rows: the scan, the end and the exit. [`plateNote`](plates/plate-note.ts) lets a person keep a note on the need. [`plateOut`](plates/plate-out.ts) keeps the end and the exit: a fail or a refused job resolves the need as failed, and the exit down the line resolves it as done. Each finds the need by the message's `process_job_id`. A person can start any of them from the dashboard's Invoke page and speak for the station.

A reviewer who scans the plate and cancels its need sends the unit to an `automated-reviewing` row; the reviewer picks the next state and submits, the unit parks that station's need, and the reviewer sets the plate on the conveyor. The station's scan claims the need when the plate arrives.

## Provisioning

[`provisionMachine`](provisioning/provision-machine.ts) adds a machine to its fleet and starts its twin. A machine whose twin is running keeps it, so provisioning is safe to repeat. The site runs it once per machine of the tutorial floor at boot, and a person runs it from the Provision Machine form.

## Trials

[`floorTrial`](trial/floor-trial.ts) runs one sales order on the mock floor as a trial. It settles its program, retains it for the mock machines, stages the files and starts `salesOrderPipeline` the way intake does, then parks its row in `trials`. A trial's sales order reports its outcome to that row instead of the cloud. The trial then reads every row of its sales order and returns each unit's path. [`floorTrialSuite`](trial/floor-trial-suite.ts) runs several flavors, each as its own trial. See [Floor trials](../../docs/trials.md).

## Rules every workflow keeps

- A workflow calls the outside world only through steps: `proxySteps(module)` from [`lib/durable.ts`](../lib/durable.ts) wraps each export of an [activity](../activities/README.md) module as a checkpointed DBOS step.
- Each wait has a signal key built from the unit id or twin id, a counter and the step (`A-1042-1-3-mounting`), so a replay finds the same escalation.
- The sales order and each unit read the site's settings once, as a step (`planSalesOrder`, `planOrder`), so a replay sees the values it started with.
