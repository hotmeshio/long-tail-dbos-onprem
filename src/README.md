# src: the site

The site is Long Tail on DBOS. Every wait is an escalation, every queue is a role, and every durable loop is a DBOS workflow. Read it in this order.

| # | Read | To learn |
|---|---|---|
| 1 | [`index.ts`](index.ts) | Boot in nine numbered steps: DBOS, Long Tail with its roles, brokers and fleet codecs, the cloud client, the asset server, the tutorial floor, intake, shutdown |
| 2 | [`workflows/sales-order/sales-order-pipeline.ts`](workflows/sales-order/sales-order-pipeline.ts) | One sales order: reserve a printer per unit, start a run per unit, collate the bag, report to the cloud |
| 3 | [`workflows/order/order-pipeline.ts`](workflows/order/order-pipeline.ts) | One unit: post a need, wait, read the answer, move on. `order-states.ts` beside it is the whole unit state machine as pure functions |
| 4 | [`workflows/twins/printer/`](workflows/twins/printer/) | A machine's twin: one escalation open per state, woken by the fleet's gateway or a broker's bind |
| 5 | [`brokers/prioritizing/`](brokers/prioritizing/) | A broker reads the queue, asks its pure policy, and reserves printers all or none in one call |
| 6 | [`fleets/station/`](fleets/station/) | A codec: the commands a station takes, and how its reports become requests and notices |
| 7 | [`handlers/plates.ts`](handlers/plates.ts), [`workflows/plates/`](workflows/plates/) | The station's side: a scan asks the site a question, and `plateIn` answers it in place, or as a workflow once its need is there |
| 8 | [`brokers/cloud-intake/`](brokers/cloud-intake/) | How sales orders arrive: claimed from the cloud on a loop, and reported back by signal key |
| 9 | [`../mock/`](../mock/) | The other side of the wire: the mock machines that answer every command above |

## Folders

| Folder | Holds | Guide |
|---|---|---|
| `workflows/` | The durable workflows: the sales order, the unit, the twins, plates in and out, provisioning | [README](workflows/README.md) |
| `activities/` | The checkpointed steps the workflows call | [README](activities/README.md) |
| `brokers/` | The four brokers and their policies | [README](brokers/README.md) |
| `fleets/` | Each fleet's commands and codec | [README](fleets/README.md) |
| `floor/` | The tutorial floor's machines, and the requests a person makes for a machine or a plate | |
| `config/` | Code-owned configuration: roles and their forms, scan schemes, search, people, workers, the workflow bot. `forms/` holds the invoke forms, `registries/` the account and role listings the stale cleanup reads | |
| `services/` | The asset server printers fetch files from, floor provisioning at boot, stale cleanup, the story sales order | |
| `lib/` | Typed clients for the cloud API and the site's own API, the logger, the work directory, DBOS helpers (`durable.ts`) | |
| `modules/` | `config.ts` reads the environment; `constants.ts` names every role, state, workflow, op and log event | |
| `types/` | The sales order and outcome shapes shared with the cloud, and the shape of a fleet command | |

Each folder with more than one module has an `index.ts` that re-exports its public names.
