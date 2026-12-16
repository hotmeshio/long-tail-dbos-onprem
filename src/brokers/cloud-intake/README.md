# Cloud intake

The site takes its sales orders from a cloud Long Tail ([long-tail-temporal-cloud](https://github.com/hotmeshio/long-tail-temporal-cloud)). The cloud advertises each approved sales order as one escalation in its `manufacturing` queue. This broker reaches out every 15 seconds over HTTPS, claims the sales orders, and starts a run for each on the factory LAN. The site makes every connection, outbound from the factory network.

| Module | Does |
|---|---|
| [`pull-orders.ts`](pull-orders.ts) | The broker. Long Tail runs it every 15 seconds; it runs one intake pass and asks to run again at once when the batch was full. An unreachable cloud is logged and tried on the next pass |
| [`run-intake.ts`](run-intake.ts) | One pass, in three numbered steps: claim, list what the site holds, stage and start what has no run yet |
| [`read-sales-order.ts`](read-sales-order.ts) | Reads the sales order a cloud row advertises from the data its workflow put on the wait: its profile and its items, each with a quantity and, when it has any, its `addons`: slugs the add-on catalog declares (`catalog/addons`). A slug the catalog does not declare refuses the sales order |
| [`stage-files.ts`](stage-files.ts) | Downloads each item's `frame` and `prescription` through signed links into `WORK_DIR/<escalationId>/`, named `<orderId>-<file>`, and verifies each checksum |
| [`dbos-runs.ts`](dbos-runs.ts) | Starts `salesOrderPipeline` with the cloud escalation id as the workflow id, so a sales order starts once however many passes see it |

## One pass

```mermaid
sequenceDiagram
  participant S as Site (intake broker)
  participant C as Cloud Long Tail
  participant D as DBOS
  S->>C: POST /api/escalations/claim-by-facets (role manufacturing, as site-1)
  C-->>S: the rows this pass claimed
  S->>C: list the rows site-1 holds
  loop each held row with no run yet
    S->>C: read the row
    S->>C: download each item's frame and prescription (signed links)
    S->>S: verify checksums into WORK_DIR/<escalationId>/
    S->>D: start salesOrderPipeline, workflow id = escalation id
  end
```

The second half reads the site's own claims, so a sales order claimed just before a crash starts on the next pass.

## The way back

The sales order's last step, [`workflows/sales-order/report.ts`](../../workflows/sales-order/report.ts), runs once its bag is collated. It resolves the cloud's escalation by its signal key `manufacturing-<salesOrderId>` with a `ManufacturingOutcome` that lists the units. While the cloud is out of reach it retries with capped backoff for as long as it takes. If the cloud stopped waiting, a `shift-lead` escalation on the site records that the sales order closed without a report.

The client for the cloud's HTTP API is [`lib/cloud-client/`](../../lib/cloud-client/). The story sales order (`npm run seed:story`, [`services/story.ts`](../../services/story.ts)) fills the same `ManufacturingRuns` contract through the DBOS client: it stages its files where a claimed sales order keeps them and enqueues `salesOrderPipeline` with the workflow id `story-<salesOrderId>`, one sales order per line, with the cloud out of the picture.

Read more: [The queue is the network edge](https://hotmesh.io/blog/the-queue-is-the-network-edge).
