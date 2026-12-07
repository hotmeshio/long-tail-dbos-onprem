# Workflows

Every workflow here is a DBOS workflow, registered under a name from `WORKFLOW` in [`modules/constants.ts`](../modules/constants.ts). Each one waits by opening an escalation with `conditional()` from `@hotmeshio/long-tail-dbos`, and wakes when someone resolves it: a machine through its fleet's gateway, a broker's bind, a person on the dashboard, or an agent over MCP. A restart of the site resumes each run from its last completed step.

| Folder | Workflow | Registered as | Waits on | Ended by |
|---|---|---|---|---|
| [`order/`](order/) | `makeGlasses` | `makeGlasses` | One need at a time in `printing`, `edging`, `mounting`, `inspecting`, `reviewing`, then `package` | The printer, the station, the reviewer, the packer |
| | `rollupBin` | `rollupBin` | One open `bin` per destination, filled by package scans | Filling up, the carrier pickup, or a shift lead's Ship now |
| [`twins/printer/`](twins/printer/) | `printerTwin` | `printerTwin` | Its state in `printers`, plus `plating` and `harvesting` needs it posts | The printing broker, the printer over MQTT, the gantry, a person |
| [`twins/gantry/`](twins/gantry/) | `gantryTwin` | `gantryTwin` | Its state in `gantry` | The gantry broker, the gantry over MQTT, a person |
| [`twins/station/`](twins/station/) | `stationTwin` | `stationTwin` | Its state in `stations` | The station over MQTT, a person |
| [`plates/`](plates/) | `plateIn` | `plateIn` | Nothing: it answers a station's entry scan by claiming the plate's need | |
| | `plateOut` | `plateOut` | Nothing: it resolves the plate's need with the station's outcome | |
| [`provisioning/`](provisioning/) | `provisionMachine` | `provisionMachine` | Nothing: it adds the machine to its fleet and starts its twin | |

## The order

[`make-glasses.ts`](order/make-glasses.ts) reads like the order's life: plan, verify files, post needs until the pack bench, report, clean up. The decisions sit in [`order-states.ts`](order/order-states.ts) as pure functions (`firstOrderState`, `nextOrderState`), so the order's state machine reads and tests on its own.

```mermaid
stateDiagram-v2
  [*] --> printing
  printing --> edging: printed and harvested
  printing --> printing: print failed, reprint
  edging --> mounting: passed
  mounting --> inspecting: passed
  inspecting --> pack: passed
  edging --> reviewing: failed, cancelled or expired
  mounting --> reviewing: failed, cancelled or expired
  inspecting --> reviewing: failed, cancelled or expired
  edging --> printing: plate lost
  printing --> reviewing: third print failed, or cancelled
  reviewing --> printing: print again
  reviewing --> edging: send to a station
  reviewing --> pack: send to packing
  reviewing --> scrapped: scrap
  pack --> [*]: scanned into its bin, reported to the cloud
  scrapped --> [*]: reported as not completed
```

[`pack.ts`](order/pack.ts) opens the destination's bin (a [`rollupBin`](order/rollup-bin.ts) run shared by every order packed while it is open) and waits for the package scan. [`report.ts`](order/report.ts) resolves the cloud's wait by signal key and retries while the cloud is out of reach.

## The twins

A twin is a workflow that never ends. It keeps one escalation open for the state its machine is in, and wakes once when the state ends:

- `printer-twin.ts`, `gantry-twin.ts`, `station-twin.ts` each hold one `await…` function per state (`awaitPlate`, `awaitOrder`, `awaitPrint`, `awaitHarvest`, …).
- `printer-states.ts`, `gantry-states.ts`, `station-states.ts` hold the transitions as pure functions.
- [`twin-watch.ts`](twins/twin-watch.ts) names what a watch listens for: an alarm, the machine going offline, the machine coming back.
- [`twin-runs.ts`](twins/twin-runs.ts) finds the run that speaks for a machine. Each run hands on to its next generation (`twin-<machineId>-g<n>`) after `TWIN_STATES_PER_RUN` states.
- [`twin-restart.ts`](twins/twin-restart.ts) restarts a twin whose run ended in an error.

A twin waiting for work is an offer: the printer in `idling` and the gantry in `waiting`. A broker's bind resolves the offer with the job, and the twin wakes with it.

## Plates

A station asks before it works. Its entry scan reaches the site as a request (see [`fleets/stations/codec.ts`](../fleets/stations/codec.ts)). [`plateIn`](plates/plate-in.ts) finds the order's need for that plate at that station, claims it for the station, and answers with the job. It asks again for twenty seconds when the plate arrives ahead of its order's need. [`plateOut`](plates/plate-out.ts) resolves the need with the station's outcome. A person can start either from the dashboard's Invoke page and speak for the station.

## Provisioning

[`provisionMachine`](provisioning/provision-machine.ts) adds a machine to its fleet and starts its twin. A machine whose twin is running keeps it, so provisioning is safe to repeat. The site runs it once per machine of the tutorial floor at boot, and a person runs it from the Provision Machine form.

## Rules every workflow keeps

- A workflow calls the outside world only through steps: `proxySteps(module)` from [`lib/durable.ts`](../lib/durable.ts) wraps each export of an [activity](../activities/README.md) module as a checkpointed DBOS step.
- Each wait has a signal key built from the order id or twin id, a counter and the step (`A-1042-3-mounting`), so a replay finds the same escalation.
- The order reads the site's settings once, as a step (`planOrder`), so a replay sees the values it started with.
