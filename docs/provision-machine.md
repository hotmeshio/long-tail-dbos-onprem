# Provision the site machine

The site machine is an Ubuntu 24.04 host with Docker. It runs Postgres and NATS as services that start at boot, and the app as the ECS Anywhere service that a version tag deploys. This guide takes a fresh Ubuntu host to a running site in six steps. The scripts are in `deploy/machine`.

Before you start, complete the first deploy in [deploy/README.md](../deploy/README.md): the stacks exist, the cloud key is stored, and the service is at zero tasks.

## 1. Get an Ubuntu host

Any Ubuntu 24.04 machine works, arm64 or amd64: 4 CPUs, 8 GB of memory and 60 GB of disk fit the site with room for order files.

### A VM on a Mac

ECS Anywhere registers a Linux host, so on a Mac the site is a Linux VM. [Multipass](https://canonical.com/multipass) creates one from the terminal:

```bash
brew install --cask multipass
multipass launch 24.04 --name site-1 --cpus 4 --memory 8G --disk 60G
multipass info site-1          # shows the VM's address
```

The VM shares the Mac's network connection. The Mac reaches the VM at the address `multipass info` prints, and the VM reaches the internet through the Mac. The site is up while the Mac is awake: closing the lid pauses the VM, and opening it resumes the site where it stopped, with every order in flight intact.

A site that serves tablets and printers on the LAN uses a machine with its own LAN address: a dedicated host, or a VM with bridged networking and a DHCP reservation.

## 2. Provision

Copy the scripts to the host and run the provisioner. From the repository root on your workstation, for the Multipass VM:

```bash
multipass transfer -r deploy/machine site-1:machine
multipass exec site-1 -- sudo AWS_REGION=us-west-2 bash machine/provision.sh
```

On any other host, copy `deploy/machine` over and run `sudo AWS_REGION=us-west-2 bash machine/provision.sh` there.

`provision.sh` installs Docker Engine, the AWS CLI, time sync and unattended security updates, then lays out the machine:

| Path | Holds |
|---|---|
| `/opt/onpremsite` | The compose file, broker configs and scripts |
| `/etc/onpremsite/site.env` | Region and paths |
| `/etc/onpremsite/secrets.env` | Postgres password and NATS token, readable by root |
| `/var/lib/onpremsite/postgres` | The database |
| `/var/lib/onpremsite/work` | Files of claimed orders, mounted into the app at `/work` |

It also installs the systemd unit `onpremsite-services`. Running the script again updates the files in place.

Time sync steps the clock whenever it is off by more than a second, so a VM on a laptop that slept is back on time shortly after it wakes. The machine's AWS credentials are signed with that clock. If the ECS agent shows disconnected after a long sleep, check the clock with `chronyc tracking`, then run `sudo systemctl restart amazon-ssm-agent ecs` to fetch fresh credentials and reconnect.

## 3. Register

Create a one-use activation on your workstation, with the profile that deployed the stacks:

```bash
aws ssm create-activation --iam-role OnPremSite-InstanceRole \
  --registration-limit 1 --default-instance-name site-1 \
  --query '[ActivationId,ActivationCode]' --output text
```

Pass the id and code to the host:

```bash
multipass exec site-1 -- sudo /opt/onpremsite/register.sh <activation-id> <activation-code>
```

`register.sh` runs four steps:

1. Installs the Systems Manager and ECS agents and registers the machine into the `onpremsite` cluster. From here the machine holds `OnPremSite-InstanceRole` through credentials Systems Manager rotates.
2. Records the image repository address.
3. Copies the Postgres password and NATS token from Secrets Manager to `/etc/onpremsite/secrets.env`.
4. Enables and starts `onpremsite-services`.

The script ends with the three services listed as healthy. Confirm the registration from your workstation:

```bash
aws ecs list-container-instances --cluster onpremsite
```

## 4. Deploy the app

Push a version tag to build the first image, then raise the service to one task:

```bash
git tag v0.1.0 && git push origin v0.1.0
gh run watch                                  # tests, image, cdk deploy

gh variable set SITE_DESIRED_COUNT --body 1
cd deploy/cdk && SITE_DESIRED_COUNT=1 npx cdk deploy OnPremSite-Site
```

ECS starts the app on the machine. Open the dashboard at `http://<host address>:3000` and sign in as `superadmin` with the generated password:

```bash
aws secretsmanager get-secret-value --secret-id OnPremSite/AdminPassword \
  --query SecretString --output text | pbcopy
```

## 5. Add a printer

A site with a real machine points it at the site's MQTT listener, which NATS serves on port 1883. Set `MQTT_BIND=0.0.0.0` in `/etc/onpremsite/site.env` and restart `onpremsite-services` to open the port to the LAN. A machine connects with MQTT 3.1.1, any username, and the NATS token as its password. The token also opens NATS itself, so a site with machines it does not manage gives them their own users in `nats.conf`.

A site with no printer yet runs the mock floor: set the repository variable `SITE_MOCK_FLOOR` to `true` and release. The mock floor runs beside the app from the same image and answers as every machine of the tutorial floor on the local broker: the printers, the gantry and the lens stations. The stations read each job's files over SMB from the `share` service in site-services, on 127.0.0.1:445 (`SHARE_BIND=0.0.0.0` in site.env opens it to the LAN). The app provisions those machines at start. A print takes 5 seconds and a station job 3; a gantry move takes its machine's `cycleSec`. Faults come from [floor trials](trials.md). To add a printer to a running site, see [Add a printer](machines.md#add-a-printer).

## 6. Remote access and MCP sign-in

[Tailscale](https://tailscale.com) gives the machine a private HTTPS name that every device on your tailnet reaches, on the LAN or away from it. In the Tailscale admin console, turn on MagicDNS and HTTPS certificates, then join the machine:

```bash
multipass exec site-1 -- sudo /opt/onpremsite/join-tailnet.sh site-1
```

The script prints a sign-in link on its first run. Open it, choose your tailnet and approve the machine. It then serves the dashboard at `https://site-1.<tailnet>.ts.net` and prints that address. The name is reachable from tailnet devices only.

Set that address as the sign-in address for MCP clients and deploy:

```bash
gh variable set SITE_OAUTH_ISSUER --body https://site-1.<tailnet>.ts.net
git tag v0.1.1 && git push origin v0.1.1
```

MCP clients connect at `https://site-1.<tailnet>.ts.net/mcp` and sign in through the dashboard's sign-in page. In Claude Code:

```bash
claude mcp add --transport http site https://site-1.<tailnet>.ts.net/mcp
```

Then `/mcp`, choose the server, and authenticate.

## Day to day

| Task | Command on the host |
|---|---|
| Service status | `sudo /opt/onpremsite/compose-services.sh ps` |
| Service logs | `sudo /opt/onpremsite/compose-services.sh logs -f postgres` |
| App container and logs | `sudo docker ps`, then `sudo docker logs -f <container>` |
| Agent status | `systemctl status ecs amazon-ssm-agent` |
| Refresh secrets after a rotation | `sudo /opt/onpremsite/sync-secrets.sh`, then `sudo systemctl restart onpremsite-services` |

The Postgres password is set when the database is first created. To rotate it, change it in Postgres with `ALTER USER`, store the same value in `OnPremSite/PostgresPassword`, run `sync-secrets.sh` and redeploy the app.

## Three nodes

The reference runs on one machine. The same image runs on three, each a node of one site, with these settings and nothing else changed:

| On every node | Why |
|---|---|
| NATS joined as a cluster, with `mqtt { stream_replicas: 3 }` (below) | JetStream holds every MQTT session, queued QoS 1 message and retained topic on all three; a client that reconnects to any node resumes its session there |
| `NODE_ID` unique to the node, the same across its restarts | The node's DBOS executor (`<SITE_ID>-<NODE_ID>`) and the site's own MQTT clients are named for it. A live node takes over the runs of a node that has stopped |
| `DBOS__APPVERSION` the same on every node | DBOS runs a workflow only on a node of its version |
| `MACHINE_MQTT_URL` and `NATS_URL` listing all three nodes, comma-separated | Each client fails over to another node |
| Postgres through the cluster's address (Patroni) | Every node reads and writes one database |
| `MACHINE_OFFLINE_DEBOUNCE_MS=60000` | After a node is lost, NATS can take most of a minute to accept a printer's command subscription again, and the printer reads offline until it does. A person is called only when a machine stays offline past this |
| `WORK_DIR` on storage every node mounts (the Samba share on DRBD), and `ASSET_BASE_URL` on an address that moves with it | A twin may run on a different node from the intake that staged its files |

One node leads each fleet's gateway, the printers' connector and the site's brokers at a time, each through a Postgres advisory lock; when it stops, another node takes them over.

The [failover drill](drill.md) runs the site on three nodes and takes one piece away at a time. These numbers were measured on compose on one machine, with Postgres failover simulated by freezing or restarting a single Postgres. They show how the software behaves, and are not an uptime promise:

- a node killed, or losing power or its network: every fleet led again within 10 s, and its pending runs moved to a live node after 60 s
- a graceful restart of each node in turn: leadership never lapsed, and each node handed its runs over as it stopped
- Postgres restarted: every fleet led again within 5 s, and no run moved
- a NATS node killed: leadership never lapsed; a print command sent as the node went can be lost, and its unit prints again after the print timeout
- in every fault, every trial shipped, no unit printed twice, and no person was called to a machine that stayed reachable

On a real site, Patroni's promotion and the address moving to the new primary add to the Postgres numbers.

```
server_name: site-1-a

cluster {
  name: site-1
  port: 6222
  routes: [nats://site-1-b:6222, nats://site-1-c:6222]
}

mqtt {
  port: 1883
  stream_replicas: 3
}
```

## Start over

```bash
multipass delete site-1 && multipass purge
```

Then deregister the machine in Systems Manager (Fleet Manager) and set `SITE_DESIRED_COUNT` back to `0`.
