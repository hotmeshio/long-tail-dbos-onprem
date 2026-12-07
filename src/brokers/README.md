# Brokers

A broker is a function Long Tail runs when an escalation changes on the queues it reads, or on a timer. Every broker here does the same three things:

1. **Read** the needs and the offers from the queues.
2. **Ask** a policy which pairs to make. The policy is a pure function in its own file, so it reads and tests on its own.
3. **Bind** each pair in one atomic call: `lt.escalations.bind` claims the need for the machine's fleet account and resolves the machine's offer with the job. The machine's twin wakes holding the job.

[`index.ts`](index.ts) declares the three brokers and what wakes each one. Long Tail runs them, and the dashboard's **Brokers** page shows each one's last pass and counts.

| Folder | Broker | Wakes on | Reads | Policy | Binds |
|---|---|---|---|---|---|
| [`printing/`](printing/) | `printing` ([`match-printing.ts`](printing/match-printing.ts)) | `printing`, `printers` | Needs in `printing`; printers `idling` in `printers` | [`pair-prints.ts`](printing/pair-prints.ts): same model and filament; the most urgent order first, a reprint ahead of a first print; the printer idle longest | The order's need to the printer, with the frame file and its hash |
| [`gantry/`](gantry/) | `gantry` ([`sequence-gantry.ts`](gantry/sequence-gantry.ts)) | `harvesting`, `plating`, `gantry` | The gantry `waiting` in `gantry`; needs in `harvesting` and `plating` | [`next-stop.ts`](gantry/next-stop.ts): head for the printer waiting longest, and serve the nearest printer on the way | The printer's need to the gantry, as one stop: lift, set, or both |
| [`cloud-intake/`](cloud-intake/) | `intake` ([`pull-orders.ts`](cloud-intake/pull-orders.ts)) | Every 15 seconds | The cloud's `production` queue, over HTTPS | One atomic claim per pass | Starts one `makeGlasses` run per claimed order ([README](cloud-intake/README.md)) |

[`rows.ts`](rows.ts) reads an escalation the way a broker sees it, and names the fleet account a machine's row belongs to.

```mermaid
sequenceDiagram
  participant O as makeGlasses (order)
  participant Q as Long Tail queues
  participant B as printing broker
  participant T as printerTwin
  O->>Q: need in printing (model, filament, frame file)
  T->>Q: offer in printers (idling)
  Q-->>B: a row changed on printing or printers
  B->>Q: read needs and idle printers
  B->>B: pairPrints(needs, printers)
  B->>Q: bind(need, offer, fleet account)
  Q-->>T: offer resolved with the job
  T->>T: send the job to the printer over MQTT
```

Read more: [Your queue is a market](https://hotmesh.io/blog/your-queue-is-a-market).
