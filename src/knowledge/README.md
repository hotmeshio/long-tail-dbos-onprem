# Knowledge

The site's domain knowledge: every list a form offers or a workflow decides by, declared in code. This folder is where a team keeps the order of its steps, the facets of each step, its baseline checklists, its reasons and its catalog of add-ons.

## Where a form's list comes from

A form field reads its list from one of three places. Choose by what the list is:

| The list is | It lives in | The form reads | Example |
|---|---|---|---|
| The same for every row of its kind, and grows over time | A lookup here, pinned by the run | `lookup.<as>` | A station's checklist, the reasons it sends a set back, the route |
| Built from this row's own order | The row's envelope, written when the row opens | `envelope.<key>` | The set's frames, the add-on checks its orders need |
| A value the workflow branches on | An inline list in the form, beside the code that branches | the list itself | Work complete or report a problem; `other` |

## How a lookup flows

1. **Declare.** A lookup names its knowledge entry, the name a form reads it by, and its data ([`lookup.ts`](lookup.ts)). Each domain has one file.
2. **Publish.** Startup writes every lookup in [`SITE_LOOKUPS`](index.ts) ([`services/publish-lookups.ts`](../services/publish-lookups.ts)). An unchanged list keeps its edition; a changed one makes a new edition. A deploy is the one way a list changes.
3. **Pin.** A run reads the edition of each lookup it needs once, as a step ([`activities/knowledge/pin-lookups.ts`](../activities/knowledge/pin-lookups.ts)): a sales order's unit when it starts, a manual set when it starts, a twin at each generation (a manual printer's twin also pins why a frame fails, for its frame harvests). A run that decides by a lookup, such as a set following its route, reads the data of the edition it pinned (`dataOf`).
4. **Refer.** Each row the run opens carries refs to the editions it pinned (`refsOf`), and its form reads `lookup.<as>` from them. A row already open keeps the list it started with.

```ts
// a station's row: its checklist, its reasons and the route, each at the edition the set pinned
lookups: refsOf(pinned, checksAt(station), reasonsAt(station), MANUAL_ROUTE),
// its own orders' add-on checks, labelled from the catalog edition the set pinned
envelope: { addonChecks: addOnChecks(ordersOf(input), dataOf(pinned, ADDONS).items, station) },
```

## Checklists

A step's standard checklist is a lookup, ticked to start (`x-lt-default-checked`): the person unticks what is wrong. An order's add-ons are a catalog lookup, and each row embeds only the checks its own orders need, none ticked: the person ticks each one on the frames. Both carry `x-lt-require-all`, so the step closes only when every item is ticked, and the server checks it too.

## The lookups

| File | Lookup | As | Read by |
|---|---|---|---|
| [`catalog.ts`](catalog.ts) | `catalog/addons` | `addons` | A manual set, to label the add-on checks each station's row embeds |
| [`line.ts`](line.ts) | `line/route` | `route` | A unit, to decide its next station; automated reviewing and packaging, for their choices |
| | `line/reject-reasons` | `reasons` | Packaging |
| [`manual-line.ts`](manual-line.ts) | `manual-line/route` | `route` | A manual set, to decide its next step; each station and manual reviewing, for their choices |
| | `manual-line/checks-<station>` | `checks` | Each station |
| | `manual-line/reasons-<station>` | `reasons` | Each station |
| | `manual-line/print-fails` | `printFails` | A manual printer's twin, for its frame's harvest row |
| [`machines.ts`](machines.ts) | `printer/service-reasons` | `serviceReasons` | A printer's Step In form, and a frame's harvest row when its printer goes for repair |
| | `printer/defects` | `defects` | A printer's Step In form |
| | `gantry/service-reasons` | `serviceReasons` | The gantry's Step In form |

To add a list: declare it in its domain's file, add it to that file's list (so `SITE_LOOKUPS` publishes it), pin it in the run whose rows read it, and refer the rows to it.
