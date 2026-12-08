# Fleets: the codec is the form

A form translates an escalation for a person. A codec translates the same escalation for a machine. Each fleet's gateway listens on the MQTT broker, and its codec turns what the machine says into the items, answers and notices Long Tail reads, and turns a command escalation into the message the machine takes.

Each fleet speaks its machines' own wire under one root, `line/v1/{site}/{fleet}/`, and declares the commands its machines take:

| Fleet | Commands | Codec |
|---|---|---|
| [`printer/`](printer/) | [`commands.ts`](printer/commands.ts): `pause`, `resume`, `cancel`, plus `print-speed` and `chamber-light` | [`codec.ts`](printer/codec.ts): Bambu's own requests and reports ([`bambu/`](printer/bambu/), ported from long-tail-mqtt-printer), bridged from each printer's broker |
| [`gantry/`](gantry/) | [`commands.ts`](gantry/commands.ts): `load-plate`, `unload-plate`, `swap-plate`, `comm-check` | [`codec.ts`](gantry/codec.ts): the generic wire with those commands |
| [`station/`](station/) | [`commands.ts`](station/commands.ts): `process_job_create` | [`codec.ts`](station/codec.ts): the line spec ([`spec/`](station/spec/)), on `line/v1/{site}/line-01/{host-eqp,eqp-host}/{machine uuid}/{commands,events,telemetry}` |

- [`command-codec.ts`](command-codec.ts) builds a codec from a list of commands: each command becomes a row op with a JSON Schema for its args, and the protocol's control ops the fleet names.
- [`index.ts`](index.ts) gives Long Tail one codec per fleet of the site, keyed `{siteId}/{fleetId}`.
- [`types/fleet-commands.ts`](../types/fleet-commands.ts) is the shape of a command: its `op`, a sentence on what it `does`, its `args` and which are `required`.

The dashboard builds each machine's **Send a command** form from these declarations, and the gateway checks a command's args against them before it sends. A new command is one entry in `commands.ts` and one case in the matching mock machine in [`mock/machines/`](../../mock/machines/).

## A station's events become questions and notices

A station asks before it works. The stations' codec ([`spec/`](station/spec/)) reads each message of the line spec and says what it asks of the site:

| Message | Becomes | Handled by |
|---|---|---|
| `product_entry_scan` | A request the site answers with `process_job_create`, under the scan's `message_id` | The [`plateIn`](../workflows/plates/plate-in.ts) workflow |
| `process_job_create_ack` with `result: ACCEPTED`, `process_start` | A notice kept on the carrier's need | The [`plateNote`](../workflows/plates/plate-note.ts) workflow |
| `process_end`, `product_exit` | A notice that settles the carrier's need | The [`plateOut`](../workflows/plates/plate-out.ts) workflow |
| `process_job_create_ack` with `result: REJECTED` | A notice that fails the need with its `reason_code` | The `plateOut` workflow |
| `alarm_occurred`, `alarm_cleared` | An alarm raised and cleared, keyed by `alarm_uuid` | The station's twin |
| `connection_status` | The station's presence | The station's twin |

The spec's message is the event the workflow reads, every field as the station sent it. The site confirms each event the spec receipts (the scan, start, end, exit and alarms) with its own `event_receipt` once it has saved it. The modules:

| File | What it holds |
|---|---|
| [`protocol.ts`](station/spec/protocol.ts) | Message names, channels, field values, the events that are receipted |
| [`envelope.ts`](station/spec/envelope.ts) | The envelope every message carries, and `local_ts` in the site's time zone |
| [`topics.ts`](station/spec/topics.ts) | The topic layout and its direction level |
| [`decode.ts`](station/spec/decode.ts) | A station's events and telemetry, read as line events |
| [`encode.ts`](station/spec/encode.ts) | The job, and one receipt per event |

## Identity

Each fleet's machines act as the fleet's one account, `line-controller-{site}-{fleet}`. A broker binds a need to that account, and a twin resolves work as that account; an escalation names its machine in `serialNumber`.

Read more: [The codec is the form](https://hotmesh.io/blog/the-codec-is-the-form), [Machines](https://hotmesh.io/docs/build/machines/#codecs), and [Machines on the wire](../../docs/machines.md) for every topic, command and recorded stream.
