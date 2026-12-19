# Floor files

A floor file declares the machines a site provisions at start, with `SITE_FLOOR=file` and `SITE_FLOOR_FILE=/app/floors/<name>.json`. Each machine reads as Provision Machine takes it. Floor files are not committed. On a file floor the `machines` service starts no mock machines.

## From a simulator

[`scripts/floor-from-sim.ts`](../scripts/floor-from-sim.ts) reads the compose file a simulator generates, writes `floors/<site>.json`, and prints the site's settings: its site id and line, where each printer's MQTT and FTPS ports are, and each printer's access code. With the simulator on the same machine, the site reaches its printers through `host.docker.internal`:

```bash
npm ci
npx tsx scripts/floor-from-sim.ts /path/to/simulator/docker-compose.yml host.docker.internal 9400 > .env
docker compose up -d --build
```

Point the simulator's gantry and stations at the site's MQTT listener, `mqtt://host.docker.internal:1893`, with the password `dev_api_secret`, and turn off the simulator's own host, so the site sends the jobs. On Linux, the simulator's containers need `extra_hosts: ["host.docker.internal:host-gateway"]` to resolve that name.

Once the printers are plating on http://localhost:3700, start sales orders with `docker compose exec app npm run seed:story -- S-2001 2`.
