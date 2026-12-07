# Fleets: the codec is the form

A form translates an escalation for a person. A codec translates the same escalation for a machine. Each fleet's gateway listens on the MQTT broker, and its codec turns what the machine says into the items, answers and notices Long Tail reads, and turns a command escalation into the message the machine takes.

Every fleet here speaks the generic line protocol (`line/v1/{site}/{fleet}/{serialNumber}/{channel}`). A fleet adds its own commands by declaring them:

| Fleet | Commands | Codec |
|---|---|---|
| [`printers/`](printers/) | [`commands.ts`](printers/commands.ts): `pause`, `resume`, `cancel`, plus `print-speed` and `chamber-light` | [`codec.ts`](printers/codec.ts): Bambu's own requests and reports ([`bambu/`](printers/bambu/), ported from long-tail-mqtt-printer), bridged from each printer's broker |
| [`gantry/`](gantry/) | [`commands.ts`](gantry/commands.ts): `load-plate`, `unload-plate`, `swap-plate`, `comm-check` | [`codec.ts`](gantry/codec.ts): the generic wire with those commands |
| [`stations/`](stations/) | [`commands.ts`](stations/commands.ts): `product_entry_call`, `process_job_create` | [`codec.ts`](stations/codec.ts): the generic wire, plus `routeReport` |

- [`command-codec.ts`](command-codec.ts) builds a codec from a list of commands: each command becomes a row op with a JSON Schema for its args, and the protocol's control ops the fleet names.
- [`index.ts`](index.ts) gives Long Tail one codec per fleet of the site, keyed `{siteId}/{fleetId}`.
- [`types/fleet-commands.ts`](../types/fleet-commands.ts) is the shape of a command: its `op`, a sentence on what it `does`, its `args` and which are `required`.

The dashboard builds each machine's **Send a command** form from these declarations, and the gateway checks a command's args against them before it sends. A new command is one entry in `commands.ts` and one case in the matching mock machine in [`mock/machines/`](../../mock/machines/).

## A station's reports become questions and notices

A station asks before it works. [`routeReport`](stations/codec.ts) reads each station report and says what it asks of the site:

| Report | Becomes | Handled by |
|---|---|---|
| `product_entry_scan` | A request the site answers with `process_job_create`, under the scan's `ref` | The [`plateIn`](../workflows/plates/plate-in.ts) workflow |
| `process_job_create_ack` with `result: ACCEPTED`, `process_start` | A notice kept on the plate's need | The [`plateNote`](../workflows/plates/plate-note.ts) workflow |
| `process_end`, `product_exit` | A notice that settles the plate's need | The [`plateOut`](../workflows/plates/plate-out.ts) workflow |
| `process_job_create_ack` with `result: REJECTED` | A notice that gives the need back | The `plateOut` workflow |
| Anything else | The generic protocol's reading of it | The gateway |

Each report names itself as `message_name` in the event the workflow reads. The site confirms every station report with one batched `cmd/event_receipt` listing the envelope ids it is done with.

## Identity

Each fleet's machines act as the fleet's one account, `line-controller-{site}-{fleet}`. A broker binds a need to that account, and a twin resolves work as that account; an escalation names its machine in `serialNumber`.

Read more: [The codec is the form](https://hotmesh.io/blog/the-codec-is-the-form), [Machines](https://hotmesh.io/docs/build/machines/#codecs), and [Machines on the wire](../../docs/machines.md) for every topic, command and recorded stream.
