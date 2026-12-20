# Fleets: the codec is the form

A form translates an escalation for a person. A codec translates the same escalation for a machine. Each fleet's gateway listens on the MQTT broker, and its codec turns what the machine says into the items, answers and notices Long Tail reads, and turns a command escalation into the message the machine takes.

Each fleet speaks its machines' own wire and declares the commands its machines take. The printers are carried under `PRINTER_TOPIC_ROOT`, `line/v1/{site}/printer/`; the gantry and the stations speak the line spec under `MACHINE_TOPIC_ROOT`, `acme/v1/{site}/{line}/`. The gantry and the stations share the line spec in [`spec/`](spec/): its envelope, topics and receipts.

| Fleet | Commands | Codec |
|---|---|---|
| [`printer/`](printer/) | [`commands.ts`](printer/commands.ts): `pause`, `resume`, `cancel`, plus `print-speed` and `chamber-light` | [`codec.ts`](printer/codec.ts): Bambu's own requests and reports ([`bambu/`](printer/bambu/), ported from long-tail-mqtt-printer), bridged from each printer's broker by the fleet's connector ([`bambu/connector.ts`](printer/bambu/connector.ts)) |
| [`gantry/`](gantry/) | none: the gantry is sent one action at a time, each a handoff | [`codec.ts`](gantry/codec.ts): the line spec; each action goes out as `process_job_create` ([`encode.ts`](gantry/encode.ts)) and its reports come back as job events ([`events.ts`](gantry/events.ts)) |
| [`station/`](station/) | [`commands.ts`](station/commands.ts): `process_job_create` | [`codec.ts`](station/codec.ts): the line spec ([`events.ts`](station/events.ts) routes its events), on `acme/v1/{site}/{line}/{host-eqp,eqp-host}/{machine uuid}/{commands,events,telemetry}`, the line being the machine's production line |

- [`command-codec.ts`](command-codec.ts) builds a codec from a list of commands: each command becomes a row op with a JSON Schema for its args, and the protocol's control ops the fleet names.
- [`index.ts`](index.ts) declares the site's fleets for Long Tail (`siteFleets`): one cell per kind of machine, each with its codec, its stage along the line, the queues it takes work from, its governors, and `provision`, the workflow its machines join through.
- [`types/fleet-commands.ts`](../types/fleet-commands.ts) is the shape of a command: its `op`, a sentence on what it `does`, its `args` and which are `required`.

The dashboard builds each machine's **Send a command** form from these declarations, and the gateway checks a command's args against them before it sends. A new command is one entry in `commands.ts` and one case in the matching mock machine in [`mock/machines/`](../../mock/machines/).

## A station's events become questions and notices

A station asks before it works. The stations' codec ([`events.ts`](station/events.ts)) reads each message of the line spec and says what it asks of the site:

| Message | Becomes | Handled by |
|---|---|---|
| `product_entry_scan` | A request the site answers with `process_job_create`, under the scan's `message_id` | The `plateIn` [handler](../handlers/plates.ts), in place; the [`plateIn`](../workflows/plates/plate-in.ts) workflow when its need is not there yet |
| `process_job_create_ack` with `result: ACCEPTED`, `process_start` | Kept on the line and receipted, with no row: the end carries the start time | Nothing |
| `process_end`, `product_exit` | A notice that settles the carrier's need | The `plateOut` handler, in place; the [`plateOut`](../workflows/plates/plate-out.ts) workflow when the report before it is not kept yet |
| `process_job_create_ack` with `result: REJECTED` | A notice that fails the need with its `reason_code` | The `plateOut` handler, or its workflow |
| `alarm_occurred`, `alarm_cleared` | An alarm raised and cleared, keyed by `alarm_uuid` | The station's twin |
| `connection_status` | The station's presence | The station's twin |

A handler answers or records the message as the site receives it, with no row and no workflow. When it cannot yet (the need is not parked, the report before it is not kept, the station is in servicing), the message parks as a row and its workflow takes it from there, as it would with no handler. A scan delivered twice claims the same need again and comes to the same job.

The spec's message is the event the handler or workflow reads, every field as the station sent it. The site confirms each event the spec receipts (the scan, start, end, exit and alarms) with its own `event_receipt` once it has saved it. The modules:

| File | What it holds |
|---|---|
| [`spec/protocol.ts`](spec/protocol.ts) | Message names, channels, field values, the events that are receipted |
| [`spec/envelope.ts`](spec/envelope.ts) | The envelope every message carries, and `local_ts` in the site's time zone |
| [`spec/topics.ts`](spec/topics.ts) | The topic layout and its direction level |
| [`spec/decode.ts`](spec/decode.ts) | A machine's alarms, presence and filtering, shared; each kind reads its own events |
| [`spec/encode.ts`](spec/encode.ts) | A job, and one receipt per event |
| [`station/events.ts`](station/events.ts), [`station/job.ts`](station/job.ts) | A station's events as requests and notices, and what its job carries |

## The gantry's reports end its action

The gantry is sent one action at a time: a handoff the gateway sends as `schedule_gantry`, whose job id is the action's `action_id`. [`gantry/events.ts`](gantry/events.ts) reads its reports into job events for that action: `schedule_gantry_ack` claims or refuses the handoff, `product_unload` names the plate taken off and the blank seated, the placement `product_entry_scan` confirms the blank, and `product_exit` releases the printed plate. The gantry's twin watches those events; see [The gantry moves a plate](../../docs/machines.md#the-gantry-moves-a-plate).

## Identity

Each fleet's machines act as the fleet's one account, `line-controller-{site}-{fleet}`. A broker binds a need to that account, and a twin resolves work as that account; an escalation names its machine in `serialNumber`.

Read more: [The codec is the form](https://hotmesh.io/blog/the-codec-is-the-form), [Machines](https://hotmesh.io/docs/build/machines/#codecs), and [Machines on the wire](../../docs/machines.md) for every topic, command and recorded stream.
