# Floor files

A floor file declares the machines a site provisions at start, with `SITE_FLOOR=file` and `SITE_FLOOR_FILE=/app/floors/<name>.json`. Each machine reads as Provision Machine takes it. `{site}` anywhere in the file reads as the site's `SITE_ID`, so one file serves any site whose machines are named after it. On a file floor the `machines` service starts no mock machines.

## From a simulator

[`sim.json`](sim.json) is a printer-farm simulator's floor: 100 printers named by their cubby (`{site}-0-L-1-3`: cell, side, row, column), a gantry, a gluer and a trimmer on line `cell-0`. [`.env.example`](../.env.example) points the site at it: the simulator's ports on this machine, one per rack position, and each printer's access code. These steps run the site and the simulator on one laptop with Docker Desktop and git.

**1. Get the site and name your facility.**

```bash
git clone -b luke/sim-crosscheck https://github.com/hotmeshio/long-tail-dbos-onprem.git
cd long-tail-dbos-onprem
cp .env.example .env
```

Open `.env` and set the two names your simulator uses on the wire. Its topics read `<slug>/v1/<site>/<line>/...`.

| Setting | Change | To |
|---|---|---|
| `SITE_ID` | `ironforge` | the simulator's site; its printers are named `<site>-0-L-0-0` and up |
| `MACHINE_TOPIC_ROOT` | `acme` in `acme/v1` | the simulator's topic slug, which its gantry and stations publish under |

If either name is wrong, the site provisions the floor but never hears the simulator.

**2. Start the site.** The first build takes a few minutes. The dashboard is at http://localhost:3700 (`superadmin` / `l0ngt@1l`).

```bash
docker compose up -d --build
```

**3. Start the simulator.** Point its gantry and stations at the site's MQTT listener with the password `dev_api_secret`, and turn off its own host so the site sends the jobs:

```bash
SIM_PROTOCOL_BROKER=mqtt://host.docker.internal:1893 SIM_HOST_AUTO=0 docker compose up -d
```

On Linux, the simulator's containers need `extra_hosts: ["host.docker.internal:host-gateway"]` to resolve that name. Within a minute the Machines page shows the printers plating and the gantry loading plates.

**4. Start sales orders.** Each command starts one sales order with that many units. A sales order id runs once, so use a new one each time.

```bash
docker compose exec app npm run seed:story -- S-2001 2
docker compose exec app npm run seed:story -- S-2002 4
```

**5. Connect Claude Code.** Register the site once, from any folder:

```bash
claude mcp add --transport http --scope user site http://localhost:3700/mcp
```

Quit Claude Code and start it again so `site` appears. Run `/mcp`, choose `site`, then Authenticate. A browser opens the dashboard's sign-in page; sign in and approve. Then ask, for example, "is the line healthy?" or "where is S-2001?". After a wipe, run `/mcp` and Authenticate again.

**Stop, change and reset.**

| Task | Command |
|---|---|
| Stop the site | `docker compose stop` |
| Start it again | `docker compose up -d` |
| Change `SITE_ID` after the first start | edit `.env`, then `docker compose down -v` and `docker compose up -d` |
| Change `MACHINE_TOPIC_ROOT` | edit `.env`, then `docker compose up -d` |
| Wipe it and start fresh | `docker compose down -v`, then `docker compose up -d`, and restart the simulator |

Changing `SITE_ID` needs the wipe: the printers the site provisioned under the old name stay on the floor otherwise.

### Another simulator layout

[`scripts/floor-from-sim.ts`](../scripts/floor-from-sim.ts) rewrites `sim.json` from the compose file a simulator generates, and prints the settings that reach it. Use it when the simulator's printers, ports or line change (it needs Node 22 and `npm ci`):

```bash
npx tsx scripts/floor-from-sim.ts /path/to/simulator/docker-compose.yml host.docker.internal 9400
```

Copy the printed settings over the matching lines in `.env`.
