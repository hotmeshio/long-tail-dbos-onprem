# Floor files

A floor file declares the machines a site provisions at start, with `SITE_FLOOR=file` and `SITE_FLOOR_FILE=/app/floors/<name>.json`. Each machine reads as Provision Machine takes it. Floor files are not committed. On a file floor the `machines` service starts no mock machines.

## From a simulator

[`scripts/floor-from-sim.ts`](../scripts/floor-from-sim.ts) reads the compose file a simulator generates, writes `floors/<site>.json`, and prints the site's settings: its site id and line, where each printer's MQTT and FTPS ports are, and each printer's access code. These steps run the site and the simulator on one laptop with Docker Desktop, Node 22 and git.

**1. Build the floor.** The site reaches the simulator's printers through `host.docker.internal`. The last line sets the address MCP clients sign in at.

```bash
git clone -b luke/sim-crosscheck https://github.com/hotmeshio/long-tail-dbos-onprem.git
cd long-tail-dbos-onprem
npm ci
npx tsx scripts/floor-from-sim.ts /path/to/simulator/docker-compose.yml host.docker.internal 9400 > .env
echo "LT_OAUTH_ISSUER=http://localhost:3700" >> .env
```

Run the script again whenever the simulator's compose file changes.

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

Quit Claude Code and start it again so `site` appears. Run `/mcp`, choose `site`, then Authenticate. A browser opens the dashboard's sign-in page; sign in and approve. Then ask, for example, "is the line healthy?" or "where is S-2001?". After a reset, run `/mcp` and Authenticate again.

**Stop and reset.**

| Task | Command |
|---|---|
| Stop the site | `docker compose stop` |
| Start it again | `docker compose up -d` |
| Wipe it and start fresh | `docker compose down -v`, then step 2, and restart the simulator |
