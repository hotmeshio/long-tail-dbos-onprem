# Failover drill

The reference runs on one node. The drill runs it on three and takes one piece away at a time while two trials run, one on each line. It then checks that the site rode the fault out:

- every trial shipped
- no unit was printed twice
- no person was called to a machine that stayed reachable
- every pending run has a live node
- leadership of every fleet came back to a live node in time

It is a script you run on purpose. It is no part of `npm test` or CI.

## Run it

```bash
docker compose -f docker-compose.yml -f docker/drill/docker-compose.yml up -d --build
npm run drill -- --list                       # the faults
npm run drill -- kill-node pg-restart         # some of them
npm run drill -- all --out drill.json         # every fault, with a JSON report
```

The drill stack is the site's compose stack plus [`docker/drill/docker-compose.yml`](../docker/drill/docker-compose.yml):

- three app nodes (`app`, `app-2`, `app-3`, with `NODE_ID` `node-1` to `node-3`), each running one node process, so a stop reaches the app's own shutdown
- a three-node NATS cluster ([`docker/drill/nats.conf`](../docker/drill/nats.conf)) with every MQTT session kept on all three
- one Postgres

The site provisions its tutorial floor as it starts. The drill reads `POSTGRES_HOST_PORT`, `LT_ADMIN_USER` and `LT_ADMIN_PASSWORD` as compose does, and `COMPOSE_FILE` when the stack was started with other files. Each fault waits for a whole site first: every node serving and beating, every printer up and idle, and no trial running.

## The faults

| Fault | What it does | What must hold |
|---|---|---|
| `kill-node` | SIGKILL the node leading the printers, mid-print | Leadership back within 30 s; the node's runs move to a live node |
| `power-loss` | Cut the leading node off the network, then kill it, so it dies without closing a connection | Leadership back within 60 s; the node's runs move |
| `partition` | Cut the leading node off the network for 90 s while it keeps running, then reconnect it | Leadership back within 60 s; the node stands down, and no two nodes lead at once |
| `rolling-restart` | Restart each node in turn with a graceful stop, as a deploy does | Leadership back within 30 s; a stopped node hands its runs to a live one |
| `nats-node` | Kill the NATS node first in every client's list for 60 s | Leadership never lost |
| `box-loss` | A whole machine loses power: SIGKILL the node leading the printers, the NATS node first in every client's list, and Postgres, which starts again 20 s later as a promoted replica would | Leadership back within 60 s; the node's runs move; no pending run is left without a live node |
| `pg-pause-30`, `pg-pause-90` | Freeze Postgres: every connection hangs, none drops | Leadership back within 30 s of the thaw; no run changes node |
| `pg-restart` | Restart Postgres: every connection and every advisory lock drops | Leadership back within 60 s; no run changes node |
| `printer-power` | Switch printer `p1s-08` off for 90 s, then on | The connector marks it down and up; only it is called offline; its twin returns to idle by itself |
| `duplicate-executor` | Start a fourth process under the leading node's executor id | The process refuses to start |

The mock machines take a power switch on `sim/v1/<site>/power/<machineId>` (`off` or `on`) for the `printer-power` fault ([`mock/power.ts`](../mock/power.ts)).

## What the numbers mean

Measured on compose on one machine, a Mac running Docker Desktop, with every node, the NATS cluster and Postgres on that one host. Postgres failover is simulated: a single Postgres is frozen or restarted. On a real site, Patroni's promotion and the address moving to the new primary add to the Postgres numbers, and a network between hosts adds to all of them. They show how the software behaves under each fault. They are not an uptime promise.

| Fault | Leadership back | Runs moved | Other numbers |
|---|---|---|---|
| `kill-node` | within 1 s | 3 runs after 57 s | printers read down at most 0.2 s; 7 offline state flaps, longest 73 ms |
| `power-loss` | 8 s | 13 runs after 61 s | no printer read down |
| `partition` | 10 s | 12 runs after 60 s | no printer read down |
| `rolling-restart` | within 1 s | handed over 2 s and 15 s in | each node back in 11 to 12 s; 8 flaps, longest 59 ms |
| `nats-node` | never lost | none | no printer read down; trials shipped 1 min after the fault |
| `box-loss` | 25 s | 12 runs after 84 s | printers read down at most 31 s; trials shipped 2.1 min after the fault |
| `pg-pause-30` | at the thaw, after 28 s frozen | none | no printer read down |
| `pg-pause-90` | at the thaw, after 95 s frozen | none | no printer read down |
| `pg-restart` | 5 s | none | no printer read down |
| `printer-power` | not affected | none | read down after 0.5 s; up 1 s after power on, its twin idle after 1.5 s |
| `duplicate-executor` | not affected | none | refused after 15 s |

Every trial shipped in every fault, no unit was printed twice, and no person was called to a machine that stayed reachable.

**Flaps.** A node that dies mid-session leaves its connector's last will, `0` on each printer's `.../bridge`, and the next leader says `1` a moment later. In that moment a printer's twin can read offline: a state row that closes within milliseconds. Nobody is called, because a person is called only after the offline grace (`MACHINE_OFFLINE_DEBOUNCE_MS`, 60 s on the drill's three nodes). MQTT 5's will delay would remove the flap, but the NATS MQTT listener speaks MQTT 3.1.1.

**Runs moved.** A node that dies leaves its runs pending. A live node takes them over once the dead node's heartbeat is 60 s old (`long-tail-dbos`, `startExecutorTakeover`), and runs them on from their last recorded step. A node that stops gracefully removes its heartbeat once DBOS has stopped, so a live node takes its runs at once.

**A command lost to a NATS node.** When a NATS node goes, JetStream takes 10 to 15 s to move the sessions it led. A connector that reconnects in that window can be refused its subscription; it asks again until the broker grants it, but a print command the gateway sent in those seconds goes unheard. The gateway gives up after its attempts (`MACHINE_DISPATCH_ATTEMPTS`, `MACHINE_REPLY_TIMEOUT_MS`), knowing the printer does not hold the job, and withdraws the job. The printer's twin releases the unit to ask for a printer again as the same attempt, and the printer idles on its plate. A second job in a row that a printer never takes sends that printer to servicing.

**Runs a live node lost.** While Postgres is away, a run on a surviving node can fail with an error DBOS does not retry and leave the process, its workflow still pending under that node. The node is alive and beating, so no other node takes the workflow. Each node checks its own pending workflows on every beat and hands back to its queue any that its process has not held for three beats in a row (`site.dbos.resumed_lost`).

**Leadership back.** Each fleet's gateway, and the printers' connector, lead through a Postgres advisory lock. A holder pings its lock's connection every 3 s and stands down when a ping fails or takes longer than 3 s. Postgres ends a silent session after about 11 s, freeing its locks for the next node. Long Tail sets these keepalives on every session it opens, so there is nothing to set on the server.
