# Floor trials

A floor trial runs one sales order on the mock floor with the faults its flavor programs, and reports each unit's path to the bag. Every fault resolves, so every trial ends with the bag closed and the sales order reported to its trial. The trials are the site's test bed: each fault the line spec and the printer can produce has a way to be shown, run and checked on a laptop.

## Run a trial

On the dashboard, open **Workflows**, invoke **floorTrial**, pick a flavor and submit. Only the flavor is required; it fills in every setting left empty. The workflow's result is the trial's report.

Over MCP, `invoke_workflow` takes the same settings:

```json
{ "workflowType": "floorTrial", "data": { "flavor": "custom", "printerRate": 50, "packagingRate": 25 } }
```

**floorTrialSuite** runs several flavors, each as its own trial, with the same settings on top, and has shipped when every trial has shipped:

```json
{ "workflowType": "floorTrialSuite", "data": { "flavors": ["reprint", "station-return", "custom"], "printerRate": 50, "packagingRate": 25 } }
```

With `flavors` empty it runs every flavor. The trials run one after another, so each has the printers to itself.

Trials need a site that plays the mock floor (`SITE_FLOOR`), locally in compose or on a deployed site with `SITE_MOCK_FLOOR`.

## Flavors

| Flavor | Label | What it tries |
|---|---|---|
| `golden` | Golden path | Every machine and every person does the right thing. Each unit prints, rides the three stations, and goes in the bag. |
| `reprint` | Reprint | Every unit's first print fails. The reviewer prints it again, and the second print goes on to the bag. |
| `station-return` | Back from trimming to covering | Trimming fails every plate on its first visit. The reviewer sends it back to covering, and it rides covering and trimming again. |
| `printers` | Printer trouble | Printers pause, run out of filament, or fail. The crew services them; lost prints are printed again. |
| `gantry` | Gantry trouble | The gantry refuses moves, finds empty beds, reads the wrong plate, or jams. A bare bed sends the printer to servicing and the unit to print again; anything else the gantry caused sends the gantry to servicing until the crew signs it back. |
| `nest` | Gantry nest | Six prints finish together. The gantry swaps the first five onto its nest's blanks and leaves the sixth bed bare, so that printer asks for a load. The full nest is released onto the outfeed, the gantry refills and loads the bare printer, and each plate reaches covering only after it leaves the nest. |
| `gantry-restart` | Gantry restart | Six prints finish together, and the gantry restarts after some unloads with plates in its nest, forgetting which they are. The site asks for its state, tells it the plates it recorded, and every exit names its unit again. |
| `stations` | Station trouble | Stations miss scans, refuse jobs, pause, fault, fail plates, or abort. The reviewer routes each stopped unit. |
| `packaging` | Packer rejects | The packer turns units back with a reason and a suggested step. The reviewer follows the suggestion. |
| `custom` | Custom | Every area opens at 0%. Set the rates you want, for example printers at 50% and the packer at 25%. |
| `chaos` | Chaos | Every area of the automated line at 25%, any kind of fault. The trial still ends with every unit in the bag. |
| `manual-golden` | Manual golden path | The sales order goes to the manual line. Every frame prints, the harvester walks the set into one bag, and the set rides gluing, trimming and quality inspecting by hand. |
| `manual-reprint` | Manual reprint | The harvester turns down every frame of the first harvest. The bag hangs by printing, the frames print again as a new harvest, and the harvester adds them to the waiting bag. |
| `manual-send-back` | Manual send-back | Quality inspecting sends the set back to trimming on its first visit. The whole bag rides trimming and quality inspecting again. |
| `manual-addons` | Manual add-ons | The first order carries a temple engraving and a textured finish. Trimming checks the finish, and quality inspecting checks both, each on its own checkbox beside the standard checks. |

Flavors live in [`src/trials/flavors.ts`](../src/trials/flavors.ts). A flavor names the areas of the form it opens and the settings it starts from.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `flavor` | `golden` | The starting point |
| `line` | the flavor's | `line-01` (automated) or `line-02` (manual). The manual flavors run on `line-02`, every other flavor on `line-01` |
| `units` | 3 | Units in the sales order, 1 to 8; each needs a printer, so the `nest` flavors want `PRINTERS_PER_LINE` of 6 or more |
| `crew` | `auto` | `auto`: the crew brokers pack, review and service. `people`: the rows wait for people at the dashboard |
| `pace` | `fast` | `fast`: a print takes 10 s, a plate rides 3 s to each station, a station works 3 s, and the crew answers after 3 s. `floor`: the mock floor's own timings, the conveyor's `CONVEYOR_MIN_AGE_SECONDS` and a 30 s crew |
| `faultAttempts` | 1 | How many of a unit's tries at an area a fault may strike, 1 to 3 |
| `seed` | new | Replays a trial: the same seed and settings strike the same tries |
| `deadlineMinutes` | 60 | How long the trial waits for its bag |
| `printerRate`, `gantryRate`, `stationRate`, `packagingRate`, `manualRate` | 0 | Percent of tries the area's faults strike |
| `printerKind`, `gantryKind`, `stationKind`, `packagingKind`, `manualKind` | `any` | One kind of fault, or any kind chosen per strike |
| `printerOnPause` | `resume` | What servicing decides for a paused print: `resume`, or `lost` to print again |
| `stationAt` | `any` | The station the faults strike at |
| `stationRoute` | `back-one` | Where the reviewer sends a unit a station stopped: `back-one`, `redo` or `reprint` |

## How a trial runs

```mermaid
sequenceDiagram
  participant T as floorTrial
  participant M as mock machines
  participant S as salesOrderPipeline
  participant C as crew brokers
  T->>T: plan: trial id T-4F2A9C, seed, units, program
  T->>M: program, retained on sim/v1/<site>/trials/<salesOrderId>
  T->>S: start the sales order, as intake does
  T->>T: park the trials row trial-<salesOrderId>
  Note over M: each machine decides its own faults from the program
  M-->>S: the line spec and Bambu messages, faults and all
  C->>S: pack, review and service the trial's rows
  S->>T: resolve the trials row with the outcome
  T->>T: each unit's path, read from its rows
  T->>M: clear the program
```

1. **Plan.** The trial checks its settings, names its sales order `T-` plus six hex digits, picks a seed, and writes its program: the units, the rates and kinds, the crew, the pace.
2. **Program.** The program is retained on `sim/v1/<site>/trials/<salesOrderId>`. A real machine never reads it. Each mock machine follows every trial's program and decides, by unit, whether a fault strikes the work in front of it. The fault's messages come from the machine, as they would on the floor.
3. **Sales order.** The trial stages the files and starts `salesOrderPipeline` the way intake starts a cloud order. The brokers, twins and machines take it from there.
4. **Crew.** The packing, reviewing and servicing brokers stand in for the people on the trial's rows; on the manual line the manual crew harvests, glues, trims, inspects and reviews the set.
5. **Report.** The sales order reports its outcome to the trial's row instead of the cloud: the trial plays the cloud. The trial reads every row of its sales order and returns each unit's path.

### Every trial ends

- A fault strikes only on a unit's first `faultAttempts` tries at an area: its prints, its gantry moves, its visits to final inspection.
- A station fault strikes only on a plate's first visit to that station. A plate sent back to a station runs clean there.
- So even at 100% a unit runs clean after its faulted tries, and every unit reaches the bag.
- The decision is [`strikes()`](../src/trials/strikes.ts): a hash of the seed, the unit, the try and the area against the rate. The mock machines and the packing crew share it, so a seed replays a trial exactly.

## The crew

The crew brokers run only on a site that plays the mock floor, and act only on rows of a running trial whose crew is `auto`. A cloud sales order on the same floor waits for people. Each waits its trial's crew time before it acts, as a person takes a moment to get there.

| Broker | Reads | Acts |
|---|---|---|
| `packing` ([`pack-units.ts`](../src/brokers/crew/pack-units.ts)) | `packaging`, the trial's program | Rejects the unit with the reason its program strikes and the step that reason suggests, or adds the unit to its bag the way the bag scan does |
| `reviewing` ([`review-units.ts`](../src/brokers/crew/review-units.ts)) | `automated-reviewing` | Sends the unit on with [`nextStepOf()`](../src/brokers/crew/decide.ts): a packer's rejection where the packer suggested, a station's stop by the trial's route, anything else to print again |
| `servicing` ([`service-machines.ts`](../src/brokers/crew/service-machines.ts)) | `print-servicing`, `gantry-servicing`, `station-servicing` | Signs the machine back with the plate on its bed; a paused print resumes or is called lost as the program says |
| `manual` ([`work-sets.ts`](../src/brokers/crew/work-sets.ts)) | `batch-harvesting`, `print-harvesting`, `hand-gluing`, `hand-trimming`, `hand-inspecting`, `manual-reviewing` | Answers for the whole set: the harvester starts the harvest, then on the walk answers each frame, turning down the frames the program strikes, each station ticks every check on its pinned checklist, quality inspecting sends the set back when the program strikes, and the reviewer sends a stopped set back to its station or prints its frames again |

## Faults

The catalog lives in [`src/trials/faults/`](../src/trials/faults/), one file per area. The form's choices and help tables come from it.

### Printers (Bambu P1S)

| Fault | Kind | The machine sends | What it means | Long Tail | Recovery |
|---|---|---|---|---|---|
| Paused by an error | `print-paused` | `print_error` 0300-8008 at 40%, `gcode_state` PAUSE | The printer stops part way with the print on its plate; the print can carry on once the nozzle is back in range | The printer goes to print servicing with the print aboard | The crew resumes the print, or calls it lost: then the unit goes to automated reviewing and prints again |
| Filament runs out | `filament-out` | `print_error` 07FF-8011 at 50%, `gcode_state` PAUSE | The printer stops part way with the print on its plate; a new spool lets it carry on | The printer goes to print servicing with the print aboard | The crew loads a spool and resumes, or calls the print lost |
| Print fails | `print-failed` | `gcode_state` FAILED at 60% | The print is ruined on its plate: scrap, and the plate needs cleaning before it prints again | The print is withdrawn: the unit goes to automated reviewing, the printer to print servicing | The reviewer prints it again; the crew cleans the plate and signs the printer back |

### Gantry (line spec)

| Fault | Kind | The machine sends | What it means | Long Tail | Recovery |
|---|---|---|---|---|---|
| Refuses the move | `move-refused` | `schedule_gantry_ack` REJECTED, `reason_code` INVALID_PAYLOAD | Nothing moved: the print stays on the bed, sound. The gantry cannot take the job until a person sees why | The harvest is asked again and the gantry goes to gantry servicing, so the same job is not sent again meanwhile | The crew signs the gantry back and it harvests the printer |
| Finds no plate | `empty-bed` | `alarm_occurred` WARNING GANTRY-NO-PART with the action's `action_id`; nothing moves | The printer's fault: it printed on the plate's underside or not at all, so the print is scrap. The gantry did its part | The print fails: the unit goes to automated reviewing and the printer to print servicing. The gantry goes back to waiting | The crew clears the bed and signs the printer back with its plate; the reviewer prints the unit again |
| Reads another plate | `wrong-tray` | `product_unload` naming, in `carrier_id`, a plate the site did not expect | The plate on the outfeed is the printed one; only its label differs from the site's record | The harvest completes; the unit carries on with the plate the gantry read | Nothing to do: the stations find the unit by the plate read at pick |
| Jams mid-move | `gantry-alarm` | `alarm_occurred` CRITICAL GANTRY-JAM with the action's `action_id` and the plate it held, then `alarm_cleared` | The gantry's fault: it stopped holding the printed plate, so the bed is bare and the print's state is unknown until a person sees it | The print is lost: the unit goes to automated reviewing, the gantry to gantry servicing, and the bare printer asks for a blank plate | The crew clears the gantry and signs it back, then loads the printer; the reviewer sends a sound plate on or prints the unit again |
| Restarts with plates in its nest | `gantry-restart` | The unload and placement as usual, then a Last Will, a BIRTH, and a `gantry_state` with `state_known` false | The printed plates are still in the nest, but the gantry no longer knows which they are, so it cannot name them as they leave | The site asks for its state and sends `restore_gantry_state` with the plates it recorded in the nest; the gantry carries on | Nothing to do: each `product_exit` names its unit again |

### Stations (line spec)

| Fault | Kind | The machine sends | What it means | Long Tail | Recovery |
|---|---|---|---|---|---|
| Cannot read the label | `scan-missed` | 3 `product_entry_scan` NO_READ, then `alarm_occurred` WARNING 10111 QR code not found while it holds the plate, then a READ and `alarm_cleared` | The plate is sound; only its label cannot be read, and the station holds it at the entry | The warning is recorded and the station keeps running; the read starts the visit | A person cleans or replaces the label and the station reads it |
| Cannot use its files | `recipe-unavailable` | `process_job_create_ack` REJECTED, `reason_code` RECIPE_UNAVAILABLE (covering: roller path could not be generated from the outline file; trimming: cut path could not be generated from the outline file), exit REJECTED_ENTRY | The station never touched the plate; it cannot work from the job's files. The station itself is sound | The need fails: the unit goes to automated reviewing | The reviewer routes the unit per the trial |
| Pauses | `station-paused` | `alarm_occurred` WARNING (covering 10201 Cover material low, trimming 10102 Vision result out of range), then `alarm_cleared` | The station waits mid-cycle with the plate inside; nothing is lost | The warning is recorded and the station keeps running; only a critical alarm stops it | The station finishes the plate on its own |
| Faults | `station-fault` | `alarm_occurred` CRITICAL (covering 3004 Vacuum not achieved, trimming 1002 Safety guard open), `process_end` FAILED, exit MANUAL_REMOVAL | The cycle stopped part way (covering lost its vacuum, trimming's guard opened mid-cut), so the plate may be partly worked. The station needs a person | The need is lost: the unit goes to automated reviewing, and the station to station servicing, holding its plates on the conveyor | The crew signs the station back; the reviewer routes the unit per the trial |
| Fails the plate | `quality-fail` | `process_end` COMPLETED, `outcome` FAIL, defect 201 (cover_temp_c) or 101 (trim_offset_mm) out of tolerance, exit MANUAL_REMOVAL | The work is out of tolerance; the station is sound. The plate may be reworked or printed again | The need fails: the unit goes to automated reviewing | The reviewer routes the unit per the trial |
| Aborts the job | `aborted` | `process_end` ABORTED, `outcome` PENDING with no defect code, exit MANUAL_REMOVAL | The station stopped before working the plate; the plate is sound | The need goes back to its queue | The plate rides the conveyor back in and the station runs it again |

### Final inspection (the packer)

| Fault | Kind | The machine sends | What it means | Long Tail | Recovery |
|---|---|---|---|---|---|
| Cosmetic defect | `cosmetic` | The packing crew rejects the unit and suggests trimming | The unit is sound but its edge is rough; another pass at trimming can clean it up | The unit goes to automated reviewing with trimming suggested | The reviewer follows the suggestion |
| Cover fit | `fit` | The packing crew rejects the unit and suggests covering | The cover does not sit flat on the part; covering can lay it again | The unit goes to automated reviewing with covering suggested | The reviewer follows the suggestion |
| Prescription out of tolerance | `prescription` | The packing crew rejects the unit and suggests a new print | The print itself is out of tolerance: scrap, so the unit prints again | The unit goes to automated reviewing with printing suggested | The reviewer prints it again |
| Damaged | `damaged` | The packing crew rejects the unit and suggests a new print | The unit was damaged on the line: scrap, so the unit prints again | The unit goes to automated reviewing with printing suggested | The reviewer prints it again |

### Manual line (the people)

| Fault | Kind | The machine sends | What it means | Long Tail | Recovery |
|---|---|---|---|---|---|
| Frame failed at harvest | `frame-failed` | The harvesting crew marks the frame failed: first layer did not stick | The frame is scrap; the good frames go in the bag, and the bag hangs by printing | The frame prints again on the next free printer on the manual line, and the harvester adds it to the waiting bag | The whole set goes on to gluing once every frame is good |
| Set sent back from quality inspecting | `sent-back` | The quality inspecting crew reports a problem: edges or surface need another pass | The whole set goes back as one bag | The set goes back to trimming | The set rides trimming and quality inspecting again |

A harvest fault strikes on the set's first `faultAttempts` harvests, and a send-back on its first visits to quality inspecting.

## Reading a report

```text
T-89FA82 reprint seed 977756289 -> shipped 2.9 min {"units": 2, "bagged": 2, "prints": 4, "stops": 2, "rejects": 0}
   T-89FA82-A-1 printing > review printing (print-failed) → printing > prioritizing > printing > covering > trimming > packed
   T-89FA82-A-2 printing > review printing (print-failed) → printing > prioritizing > printing > covering > trimming > packed
```

A manual line trial also reports its `set`: the rows of the whole bag, in order.

```text
T-A8DB47 manual-reprint -> shipped 0.8 min {"units": 3, "bagged": 3, "prints": 6, "stops": 0, "rejects": 0}
   set: harvest (3 frames): T-A8DB47-A-1, T-A8DB47-A-2, T-A8DB47-B-1 failed (first-layer) > harvest (3 frames) > hand-gluing > hand-trimming > hand-inspecting
   T-A8DB47-A-1 printing > prioritizing > printing
```

Each step is one row of the unit, in order. `review <step> (<reason>) → <next>` is a reviewer's decision. `open` lists rows still pending when a trial reads `stuck`.

## Add a fault

1. Add an entry to its area's file in [`src/trials/faults/`](../src/trials/faults/): its kind, label, what the machine sends, what Long Tail does, and the recovery.
2. Play it in the machine's mock ([`mock/machines/`](../mock/machines/)) where the machine decides, by its constant (`STATION_FAULT.ABORTED`).

The form offers it at once. [`faults.test.ts`](../tests/unit/trials/faults.test.ts) fails until the mock plays it, and [`trials-doc.test.ts`](../tests/unit/docs/trials-doc.test.ts) fails until this page lists it.

## Add a flavor

Add an entry to [`src/trials/flavors.ts`](../src/trials/flavors.ts) with its name, label, summary, the areas it opens and the settings it starts from.
