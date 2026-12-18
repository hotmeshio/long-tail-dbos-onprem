# The manual line

With `LINES=line-01,line-02` the site runs two lines side by side; with `line-01` alone it never provisions or routes to the manual line. `line-01` is automated: a gantry lifts each plate off its printer and a conveyor carries each unit through covering and trimming. `line-02` is manual: four printers in their own cell, and people who harvest, glue, trim and inspect by hand. The cloud sends the same sales order either way and hears back the same outcome. Only the floor differs.

This page follows one sales order down the manual line, then shows where each part lives in the code.

## Which line takes a sales order

When the site runs both lines, a sales order with an odd number goes to the automated line and an even number to the manual line ([`lineOfSalesOrder()`](../src/modules/manual-line.ts)). `S-1001` is automated and `S-1002` is manual. A sales order that names its line on its input, as a floor trial does, stays on that line.

The line rides on the sales order's printer request, so the prioritizing broker reserves printers on that line only. Printers, rows and people never cross from one line to the other.

| | Automated (`line-01`) | Manual (`line-02`) |
|---|---|---|
| Printers | `p1s-01` to `p1s-04` in cell `print`, on build plates | `p1s-05` to `p1s-08` in cell `manual-print`, printing on their own beds |
| Moves a print off the printer | The gantry, one plate at a time | A person, the whole sales order in one walk, frame by frame |
| What travels | Each unit on its own plate | Every frame of the sales order in one bag |
| After printing | Covering, trimming, then packaging | Gluing, trimming, quality inspecting |
| Who decides for a stopped unit or set | `automated-reviewing` | `manual-reviewing` |
| Workflows | `salesOrderPipeline`, then one `orderPipeline` per unit | `salesOrderPipeline`, then one `manualOrder` per sales order, with one `manualPrint` per frame print |

## One sales order, step by step

`S-1002` is two items: `A-1040` twice and `A-1041` once, three frames.

1. **Reserve.** The sales order asks `prioritizing` for three printers: `S-1002 needs 3 printers (P1S, PLA) on line-02`. The prioritizing broker reserves three idle printers on `line-02`, all or none, exactly as it does for the automated line.
2. **Print.** The sales order starts one `manualOrder` run, which starts one `manualPrint` run per frame. Each frame posts the same `printing` need an automated unit posts, so the printing broker starts it on its reserved printer the same way: the frame file goes onto the printer's card over FTPS and the gateway sends the print.
3. **Park the frame.** A manual printer has no plate to wait for. When its print finishes, its twin ends the frame's `printing` need and parks the frame's own row in `print-harvesting`: `A-1040-1 on PRN-005 needs harvesting`. The row waits for the harvester's verdict.
4. **Start the harvest.** When every frame has printed, the set parks its start in `batch-harvesting`: `S-1002 needs harvesting: 3 frames into a new bag`. Hana clicks **Start harvesting** on the list, which claims and submits it in one gesture. The set then prints the bag label on the label printer by the manual printers and claims every frame row for Hana.
5. **Walk the set.** The walk opens for Hana on its own: a second `batch-harvesting` row, born claimed by her, listing her frames. She sticks the label on a bag and goes printer to printer. A good frame is one click, **Bagged ✓** on its row. To turn a frame down, or send its printer for repair, she opens the frame's row. When the last frame is answered, the walk closes itself.
6. **Printers carry on.** Each printer reads its own frame's verdict. A printer kept printing goes back to idle; a printer sent for repair goes to `print-servicing` with the reason, `sent-for-repair:nozzle-clog`.
7. **Glue, trim, inspect.** The bag rides `hand-gluing`, `hand-trimming` and `hand-inspecting`, one row per station for the whole set: `S-1002 needs hand-gluing: 3 frames`. At each station a person scans the bag, works every frame, and submits either **Work complete**, which needs every item on the station's checklist ticked, or **Report a problem**, with a reason and the step the set goes back to.
8. **Report.** When quality inspecting passes the set, the sales order reports to the cloud with the same `ManufacturingOutcome` the automated line sends: `{ completed: true, site, salesOrderId, bagKey, units }`.

```mermaid
sequenceDiagram
  participant S as salesOrderPipeline
  participant M as manualOrder
  participant F as manualPrint (one per frame)
  participant P as printer twins
  participant H as harvester
  participant W as gluing, trimming, quality inspecting
  S->>S: reserve 3 printers on line-02
  S->>M: start the set
  M->>F: print each frame
  F->>P: printing need, bound by the printing broker
  P-->>F: frame printed: the need ends
  P->>H: one print-harvesting row per frame
  M->>H: the start, in batch-harvesting
  H-->>M: start harvesting
  M->>M: print the bag label, claim every frame for the harvester
  M->>H: the walk, born claimed by the harvester
  H-->>P: each frame: good or bad, printer kept or sent for repair
  H-->>M: the walk closes when the last frame is answered
  M->>W: one row per station for the set
  W-->>M: work complete
  M-->>S: every frame is in the bag
  S->>S: report to the cloud, as the automated line does
```

## The harvest forms

Each harvest row has its own form ([`src/config/forms/harvest-forms.ts`](../src/config/forms/harvest-forms.ts)). The start's and a frame's belong to their roles and are versioned with them; the walk's rides on its row.

| Row | Form | What the person does |
|---|---|---|
| The start (`batch-harvesting`, `phase: 1`) | The role's | **Start harvesting** claims and submits it from the list (`x-lt-submit-on-claim`), then hands off to the walk (`x-lt-transition`). It says whether this is a new bag, whose label prints now, or frames printed again for the bag waiting by printing |
| The walk (`batch-harvesting`, `phase: 2`) | On the row (`envelope.form_schema`) | The person's own frames of the set (`escalation-list`, `assigned: "me"`), each with **Bagged ✓**. The submit guard reads the same query and closes the walk when none is left (`autoResolveWhenEmpty`) |
| A frame (`print-harvesting`) | The role's, enforced on the server | Two verdicts in two sections. **The frame**: good, or bad with why (`lookup.printFails`). **The printer**: keep printing, or send for repair with what is wrong (`lookup.serviceReasons`). It starts at good and keep printing |

The set checks the walk itself before it moves on. A walk closed while a frame is still open parks again for the same person, and the set claims any straggler for them.

## A frame turned down

A frame turned down at harvest is scrap. The good frames go in the bag, and the bag hangs by printing while every frame turned down prints again, each on whichever manual printer is free. When they have printed, they are a new harvest of their own: `S-1002 needs harvesting: 1 frame, add to the bag by printing`. The label printed once; the start says no new label prints, and the walk tells the harvester to take the bag that is waiting. Once every frame is good, the whole set goes on to gluing.

A harvest that is cancelled, or expires, stops the set for manual reviewing. Its frame rows still open are withdrawn, so each of their printers goes to `print-servicing`, since a frame may still be aboard. A frame row cancelled on its own counts as turned down: the frame prints again.

A print that fails on the printer itself (a withdrawn job, a lost print) is scrap as well. That frame's `manualPrint` run asks for another printer on the line and prints again, up to three prints. A frame that still has not printed stops the set for a person after the frames that did print are harvested.

## Sending a set back

Each station can send the whole set back to an earlier step:

| Station | May send the set back to |
|---|---|
| Gluing | Printing |
| Trimming | Printing, gluing |
| Quality inspecting | Printing, gluing, trimming |

Sent back to a station, the bag rides every station from there on again. Sent back to printing, only the frames the person picks print again (every frame when they pick none), the bag waits by printing, and the set rides gluing, trimming and quality inspecting again after the harvest.

## Manual reviewing

A set stops in `manual-reviewing` when a wait is cancelled or expires, or when a frame could not print. The row reads `S-1002 needs manual reviewing: the hand-gluing wait expired`. The reviewer sends the set to printing (only the frames picked, else the frames suggested, else all) or to any station. The same reviewer, Olive, works `automated-reviewing` for the automated line; each queue has its own rules because a unit and a set move differently.

## The forms read versioned lists

Every list a manual form offers is a lookup the site declares in code ([`src/knowledge/manual-line.ts`](../src/knowledge/manual-line.ts)) and publishes at startup, so a deploy is the one way a list changes. A set pins the edition of each lookup in force when it starts, and each row it opens carries refs to those editions, so a form reads `lookup.<as>` from the list its work was done against. Change a list in code and new sets pin the new edition; a set already on the floor keeps the list it started with.

| Lookup | Read by | As |
|---|---|---|
| `manual-line/route` | The set itself, each station's row and manual reviewing | `lookup.route` |
| `manual-line/checks-hand-gluing`, `checks-hand-trimming`, `checks-hand-inspecting` | Each station's row | `lookup.checks` |
| `manual-line/reasons-hand-gluing`, `reasons-hand-trimming`, `reasons-hand-inspecting` | Each station's row | `lookup.reasons` |
| `manual-line/print-fails` | A frame's harvest row, pinned by its printer's twin | `lookup.printFails` |
| `printer/service-reasons` | A frame's harvest row, when its printer goes for repair | `lookup.serviceReasons` |

The route is the order a set meets its stations and where each may send it back. The set decides its next step by the edition it pinned, and the forms offer the same steps: a station's **Send the set back to** reads `lookup.route.sendBack.<station>`, and manual reviewing's **Next step** reads `lookup.route.steps`.

A step's checklist is the `checklist` widget reading `lookup.checks.items`. Every item starts ticked (`x-lt-default-checked`): the person unticks what is wrong, and `x-lt-require-all` holds **Work complete** until every item is ticked again. The server checks it too (`enforce_schema`). A field that shows only on a problem, such as the reason and the step to send the set back to, is required while it shows and never while it is hidden.

## Add-ons

An order may carry add-ons: embellishments added to a frame while it prints, such as a temple engraving or a textured finish. The order names them by slug on its item (`addons: ["temple-engraving"]`), and every unit of the order carries them. The site declares the add-ons it makes in one catalog, `catalog/addons` ([`src/knowledge/catalog.ts`](../src/knowledge/catalog.ts)): each add-on's slug, its name, what a person checks, and the stations that check it. The intake refuses a slug the catalog does not declare. The cloud's sales orders carry no add-ons today; a trial's do (`manual-addons`), and so does the seeded manual story, `S-1002`.

A station's form holds two checklists. **Checks** is the station's standard list, the same for every set, read from its pinned lookup and ticked to start. **Add-ons** holds one checkbox per order and add-on that station checks, built when the row opens from the set's own orders and labelled from the catalog the set pinned:

```json
{ "addonChecks": [
  { "id": "addon:A-1040:temple-engraving", "label": "A-1040 (2 frames): Engraving is crisp and spelled as ordered on the left temple" }
] }
```

The person ticks each add-on on the frames; none starts ticked, and **Work complete** waits for every one. A row whose orders carry no add-on the station checks has no `addonChecks`, and the list does not show. The row also carries a ref to the catalog edition its labels came from.

The pattern in one line: a list every row shares is a lookup the row refers to; a list built from this row's own order is written onto the row when it opens.

## The bag label

The bag label is a template on the bag scan scheme (`14`), on 4 x 2 inch thermal stock: the sales order's code, the frame count and the line ([`src/config/scan-schemes.ts`](../src/config/scan-schemes.ts)). The set issues it through the labels API with its workflow id as the idempotency key, so a step that runs twice prints once ([`src/activities/manual/bag-label.ts`](../src/activities/manual/bag-label.ts)). It goes out through the `zebra` transport ([`src/lib/zebra-transport.ts`](../src/lib/zebra-transport.ts)), which writes the ZPL to the printer named by `LABEL_PRINTER` (`host:9100`) on the floor network, and works with the internet down. With `LABEL_PRINTER` unset, as on the mock floor, the label is written to the log as `site.label.sent`.

Scanning the bag (`14:0:S-1002`) claims the set's row wherever it waits, `batch-harvesting`, `hand-gluing`, `hand-trimming`, `hand-inspecting` or `manual-reviewing`, under the badge scanned before it, and opens it. On the automated line the same scan puts a held unit in its bag.

## Queues and people

`print-servicing` serves both lines. Its list view carries a **Line** column, so a person sees at a glance which line a row belongs to. Harvesting does not: the automated line harvests a plate in `harvesting` with the gantry, and the manual line harvests a set by hand in `batch-harvesting` and `print-harvesting`.

| Role | A row is | Worked by |
|---|---|---|
| `batch-harvesting` | A set to harvest: its start, then the walk | Hana |
| `print-harvesting` | One printed frame on its printer, for its verdict | Hana, on her walk; scanning a printer opens its frame too |
| `hand-gluing` | A set whose hinges, bridge and nose pads need bonding | Gus |
| `hand-trimming` | A set whose edges and surfaces need finishing | Tia |
| `hand-inspecting` | A set's final inspection | Quinn |
| `manual-reviewing` | A set that stopped | Olive or Lee |
| `print-servicing` | A printer on either line a person looks at | Sam or Hana |

Olive holds a seat on every manual station too, so the reviewer can step in on any set.

## Floor trials on the manual line

Three flavors run on the manual line, and any flavor runs there with `line: "line-02"`:

| Flavor | What it tries |
|---|---|
| `manual-golden` | Every frame prints, the harvester walks the set into one bag, and the set rides gluing, trimming and quality inspecting |
| `manual-reprint` | The harvester turns down every frame of the first harvest; they print again as a new harvest into the waiting bag |
| `manual-send-back` | Quality inspecting sends the set back to trimming on its first visit |

The `manual` crew broker ([`src/brokers/crew/work-sets.ts`](../src/brokers/crew/work-sets.ts)) answers the manual queues for a trial's set. A trial's report adds the set's path:

```text
set: harvest (3 frames) > hand-gluing > hand-trimming > hand-inspecting
```

See [Floor trials](trials.md).

## Where it lives

| Part | File |
|---|---|
| The line choice, steps and keys | [`src/modules/manual-line.ts`](../src/modules/manual-line.ts) |
| The set's run | [`src/workflows/manual/manual-order.ts`](../src/workflows/manual/manual-order.ts) |
| How a set moves, as a pure function | [`src/workflows/manual/set-states.ts`](../src/workflows/manual/set-states.ts) |
| The rows a set opens | [`src/workflows/manual/set-waits.ts`](../src/workflows/manual/set-waits.ts) |
| One frame's print | [`src/workflows/manual/frame-print.ts`](../src/workflows/manual/frame-print.ts) |
| A printer's frame harvest row | [`src/workflows/twins/printer/frame-harvest.ts`](../src/workflows/twins/printer/frame-harvest.ts) |
| Claiming, reading and withdrawing a set's frames | [`src/activities/manual/harvest.ts`](../src/activities/manual/harvest.ts) |
| Forms, roles and lists | [`src/config/forms/harvest-forms.ts`](../src/config/forms/harvest-forms.ts), [`src/config/manual-forms.ts`](../src/config/manual-forms.ts), [`src/config/manual-roles.ts`](../src/config/manual-roles.ts), [`src/config/lists.ts`](../src/config/lists.ts) |
| Where the line is chosen | [`src/workflows/sales-order/sales-order-pipeline.ts`](../src/workflows/sales-order/sales-order-pipeline.ts) |
