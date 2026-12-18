# Activities

An activity is a step: a function that reaches outside the workflow (the database, the cloud, the disk) and whose result DBOS checkpoints. On a replay the workflow reads the checkpointed result instead of running the step again.

A workflow turns a whole module into steps with `proxySteps` from [`lib/durable.ts`](../lib/durable.ts):

```ts
import * as needActivities from '../../activities/escalations/needs';

const { cancelNeedOf, resolveNeedAs, stamp } = proxySteps(needActivities);
```

`proxySteps` wraps every function the module exports and names each step after its export. That is why each file here is one module of steps, and why an export's name stays stable: it is the step's name in the history of every run in flight.

| Folder | Module | Steps | Called by |
|---|---|---|---|
| [`order/`](order/) | [`plan.ts`](order/plan.ts) | `planSalesOrder` and `planOrder`: read the site's settings once per sales order and per unit, as a step, so a replay sees the values the run started with | `salesOrderPipeline`, `orderPipeline` |
| | [`assets.ts`](order/assets.ts) | `verifyAssets`: check each staged file against its checksum and size. `cleanWorkDir`: remove the sales order's files once its outcome is settled | `salesOrderPipeline` |
| | [`station-job.ts`](order/station-job.ts) | Not a step: `stationJobs` builds what each station is told for the unit (its files on the share, its settings), inside `planOrder` | `planOrder` |
| [`escalations/`](escalations/) | [`needs.ts`](escalations/needs.ts) | `resolveNeedAs` a fleet, `releaseNeedAs` the fleet holding it, `findNeed`, `cancelNeedOf` (sends the unit to automated reviewing), `loseNeedsOf` a faulted machine, `stamp` the time | The twins |
| | [`plates.ts`](escalations/plates.ts) | `admitPlate` at a station, answered with a PROCESS or BYPASS job; `notePlate` as it works; `closePlate` with the station's outcome | `plateIn`, `plateNote`, `plateOut` |
| [`materials/`](materials/) | [`glue.ts`](materials/glue.ts) | `registerLiner` from the prep station; `answerMaterial`, accepted or turned away from the liner's registration, keeping an accepted liner in its bay; `removeMaterial`; `loadedLots`, kept on each insole at its end | `registerLiner`, `materialIn`, `materialOut`, `plateOut` |
| [`knowledge/`](knowledge/) | [`pin-lookups.ts`](knowledge/pin-lookups.ts) | `pinLookups`: the edition of each lookup in force now, with its data, for a run to pin (see [`knowledge/`](../knowledge/)) | `orderPipeline`, `manualOrder`, the twins |
| [`manual/`](manual/) | [`bag-label.ts`](manual/bag-label.ts) | `printBagLabel`: issue the set's bag label to the label printer, keyed by the run so it prints once | `manualOrder` |
| | [`harvest.ts`](manual/harvest.ts) | `claimFrames` for the person who started a set's harvest, once every printer has parked its frame's row; `readHarvest`: each frame good, turned down, or not yet answered; `withdrawFrames`: cancel the frames still open when a harvest ends without its walk | `manualOrder` |
| [`cloud/`](cloud/) | [`report-outcome.ts`](cloud/report-outcome.ts) | `reportOutcome`: resolve the cloud's escalation by signal key | `reportToCloud` |
| [`machines/`](machines/) | [`fleet.ts`](machines/fleet.ts) | `addMachine` to its fleet. The module also exports `fleetRegistry`, which boot uses to retire fleets the code no longer declares | `provisionMachine` |
| | [`printer-files.ts`](machines/printer-files.ts) | `stageOnPrinter` puts a print file on a printer's SD card over FTPS, `clearFromPrinter` takes it off | `printerTwin` |
| | [`handoff.ts`](machines/handoff.ts) | `openHandoff` parks a handoff the gateway sends: a printer's print job as `print.project_file`, the gantry's action as `process_job_create` | `printerTwin`, `gantryTwin` |

[`index.ts`](index.ts) re-exports each module as a namespace (`activities.needs`, `activities.plates`, …) for reading and tooling. Workflows import the module file itself, so `proxySteps` wraps exactly that module's exports.

The steps act on the site's own Long Tail as the workflow bot ([`config/workflow-bot.ts`](../config/workflow-bot.ts)), or as a fleet's account when they resolve work a machine did.
