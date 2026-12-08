# Cloud intake

The site takes its orders from a cloud Long Tail ([long-tail-temporal-cloud](https://github.com/hotmeshio/long-tail-temporal-cloud)). The cloud advertises each approved order as an escalation in its `manufacturing` queue. This broker reaches out every 15 seconds over HTTPS, claims the orders, and starts a run for each on the factory LAN. The site makes every connection, outbound from the factory network.

| Module | Does |
|---|---|
| [`pull-orders.ts`](pull-orders.ts) | The broker. Long Tail runs it every 15 seconds; it runs one intake pass and asks to run again at once when the batch was full. An unreachable cloud is logged and tried on the next pass |
| [`run-intake.ts`](run-intake.ts) | One pass, in three numbered steps: claim, list what the site holds, stage and start what has no run yet |
| [`read-order.ts`](read-order.ts) | Reads the order a cloud row advertises from the data its workflow put on the wait |
| [`stage-files.ts`](stage-files.ts) | Downloads the order's `frame` and `prescription` through signed links into `WORK_DIR/<escalationId>/` and verifies each checksum |
| [`dbos-runs.ts`](dbos-runs.ts) | Starts `makeGlasses` with the cloud escalation id as the workflow id, so an order starts once however many passes see it |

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
    S->>C: download frame and prescription (signed links)
    S->>S: verify checksums into WORK_DIR/<escalationId>/
    S->>D: start makeGlasses, workflow id = escalation id
  end
```

The second half reads the site's own claims, so an order claimed just before a crash starts on the next pass.

## The way back

The order's last step, [`workflows/order/report.ts`](../../workflows/order/report.ts), resolves the cloud's escalation by its signal key `manufacturing-<orderId>` with a `ManufacturingOutcome`. While the cloud is out of reach it retries with capped backoff for as long as it takes. If the cloud stopped waiting, a `shift-lead` escalation on the site records that the order closed without a report.

The client for the cloud's HTTP API is [`lib/cloud-client/`](../../lib/cloud-client/). The story orders (`npm run seed:story`, [`services/story.ts`](../../services/story.ts)) fill the same `ManufacturingRuns` contract through the DBOS client: they stage their files where a claimed order keeps them and enqueue `makeGlasses` with the workflow id `story-<orderId>`, with the cloud out of the picture.

Read more: [The queue is the network edge](https://hotmesh.io/blog/the-queue-is-the-network-edge).
