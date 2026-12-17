# Brokers

A broker is a function Long Tail runs when an escalation changes on the queues it reads, or on a timer. Every broker here does the same three things:

1. **Read** the requests, needs and offers from the queues.
2. **Decide** with a policy. The policy is a pure function in its own file, so it reads and tests on its own.
3. **Act** in one atomic call: claim printers all or none, bind a need to an offer, or resolve a request.

[`index.ts`](index.ts) declares the brokers and what wakes each one: the printers' and the gantry's as their fleets' governors (`fleetGovernors`), the rest as the site's own (`siteBrokers`). Long Tail runs them, and the dashboard's **Brokers** page shows each one's last pass and counts.

| Folder | Broker | Wakes on | Reads | Policy | Acts |
|---|---|---|---|---|---|
| [`prioritizing/`](prioritizing/) | `prioritizing` ([`prioritize-demand.ts`](prioritizing/prioritize-demand.ts)) | `prioritizing`, `printer` | Requests in `prioritizing`: a sales order's, one printer per unit on its line, or a unit's, one printer on its line | [`rank-demand.ts`](prioritizing/rank-demand.ts): reprints first, then priority, then age; a request that does not fit is skipped | Claims the idle printers with the request's model, filament and nozzle on one line, all or none, for five minutes, then resolves the request with the line and the printers |
| [`printing/`](printing/) | `printing` ([`match-printing.ts`](printing/match-printing.ts)) | `printing`, `printer` | Needs in `printing`, each naming its reserved printer; those printers `idling` in `printer` | None: the reservation decided | Binds the unit's need to its printer, with the frame file and its hash; ends a need whose printer did not come free in five minutes as `unreserved` |
| [`gantry/`](gantry/) | `gantry` ([`sequence-gantry.ts`](gantry/sequence-gantry.ts)) | `harvesting`, `plating`, `gantry` | The gantry `waiting` in `gantry`; needs in `harvesting` and `plating` | [`next-stop.ts`](gantry/next-stop.ts): head for the printer waiting longest, and serve the nearest printer on the way | Binds the printer's need to the gantry, as one action: `UNLOAD` for a harvest, `LOAD` for a bare bed; the gantry's twin sends it once the gantry is ready for work |
| [`cloud-intake/`](cloud-intake/) | `intake` ([`pull-orders.ts`](cloud-intake/pull-orders.ts)) | Every 15 seconds | The cloud's `manufacturing` queue, over HTTPS | One atomic claim per pass | Starts one `salesOrderPipeline` run per claimed sales order ([README](cloud-intake/README.md)) |
| [`crew/`](crew/) | `packing`, `reviewing`, `servicing`, `manual`, mock floor only | `packaging` and `collating`; `automated-reviewing`; `print-servicing` and `gantry-servicing`; `batch-harvesting`, `print-harvesting`, `gluing`, `trimming`, `quality-inspecting` and `manual-reviewing`; each with `trials`, and every 5 seconds | Rows of running trials whose crew is `auto`, once they have waited the trial's crew time | [`decide.ts`](crew/decide.ts) and the trial's program ([floor trials](../../docs/trials.md)) | Packs a unit into its bag or rejects it with a reason; sends a stopped unit on; signs a machine back; walks a manual set's harvest frame by frame, then glues, trims, inspects and reviews it ([`pack-units.ts`](crew/pack-units.ts), [`review-units.ts`](crew/review-units.ts), [`service-machines.ts`](crew/service-machines.ts), [`work-sets.ts`](crew/work-sets.ts)) |
| [`conveyor/`](conveyor/) | `conveyor` ([`move-conveyor.ts`](conveyor/move-conveyor.ts)), mock floor only | `edging`, `mounting`, `inspecting`, and every 5 seconds | Unclaimed needs in the station queues, oldest first | [`arrivals.ts`](conveyor/arrivals.ts): a need that has waited `CONVEYOR_MIN_AGE_SECONDS` (30) has its plate at the station | Publishes the arrival to that station's mock over MQTT ([`mqtt-publish.ts`](conveyor/mqtt-publish.ts)); the station scans the plate and its scan claims the need |

The prioritizing and printing brokers govern the printer fleet, so they act as its account, the account its gateway uses; the gantry broker acts as the gantry fleet's. The reservation and the print are held by one account, so the gateway still ends a reserved printer's row when the printer raises an alarm or goes offline.

[`rows.ts`](rows.ts) reads an escalation the way a broker sees it, and names the fleet account a machine's row belongs to.

```mermaid
sequenceDiagram
  participant S as salesOrderPipeline
  participant U as orderPipeline (unit)
  participant Q as Long Tail queues
  participant P as prioritizing broker
  participant B as printing broker
  participant T as printerTwin
  T->>Q: offer in printer (idling, line, model, filament, nozzle)
  S->>Q: request in prioritizing (3 printers, profile)
  Q-->>P: a row changed on prioritizing or printer
  P->>Q: claimByFacets(idle printers on a line, limit 3, all or none, 5 minutes)
  P->>Q: resolve the request (line, printers)
  S->>U: start one run per unit with its printer
  U->>Q: need in printing (its printer, frame file)
  Q-->>B: a row changed on printing
  B->>Q: bind(need, that printer's offer)
  Q-->>T: offer resolved with the job
  T->>T: send the job to the printer over MQTT
```

Read more: [Your queue is a market](https://hotmesh.io/blog/your-queue-is-a-market).
