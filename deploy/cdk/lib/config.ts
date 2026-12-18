import * as cdk from 'aws-cdk-lib';

export const CONTAINER_PORT = 3000;
export const ASSET_PORT = 3001;
export const NATS_PORT = 4222;
export const NATS_WS_PORT = 9222;
export const POSTGRES_PORT = 5432;
export const MQTT_PORT = 1883;
/** MQTT 3.1.1, the version the NATS listener speaks. */
export const MQTT_PROTOCOL = '4';
/** NATS takes its token as the MQTT password; each client sends its own id as the username. */
export const MQTT_USERNAME = '{clientId}';
export const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';

/** Postgres and NATS run on the machine itself; the app shares its network. */
const HOST = '127.0.0.1';

/** Log groups the machine ships to: the app, the services beside it, and the system journal. */
export const LOG_STREAMS = ['app', 'services', 'host'] as const;
export type LogStream = (typeof LOG_STREAMS)[number];

/**
 * Deployment settings. The cloud address is required and comes from CDK
 * context or the environment:
 *   CLOUD_URL=https://cloud.example.com npx cdk deploy --all
 * The rest have defaults and take context overrides (-c name=value).
 */
export function loadConfig(app: cdk.App) {
  /** Prefix for stack names, secrets and roles. */
  const projectName: string = app.node.tryGetContext('projectName') || 'OnPremSite';

  /** Lowercase form, for names AWS requires in lowercase. */
  const projectSlug: string = app.node.tryGetContext('projectSlug') || projectName.toLowerCase().replace(/[^a-z0-9]/g, '-');

  /** The cloud Long Tail this site takes work from. */
  const cloudUrl = required(app, 'cloudUrl', 'CLOUD_URL').replace(/\/+$/, '');

  /** Image tag the service runs. The deploy workflow passes the release tag. */
  const imageTag: string = app.node.tryGetContext('imageTag') || process.env.SITE_IMAGE_TAG || 'latest';

  /** 0 until the machine is registered and an image is pushed, then 1. */
  const desiredCount = wholeNumber('desiredCount', app.node.tryGetContext('desiredCount') ?? process.env.SITE_DESIRED_COUNT ?? 0, 0, 1);

  /** The site every machine and fleet is declared under. */
  const siteId: string = app.node.tryGetContext('siteId') || 'site-1';

  /** This machine's node of the site: unique on each node, and stable across its restarts. */
  const nodeId: string = app.node.tryGetContext('nodeId') || process.env.SITE_NODE_ID || 'node-1';

  /** Changes only when workflow code changes shape. */
  const dbosAppVersion: string = app.node.tryGetContext('dbosAppVersion') || 'onprem-v1';

  /** Where machines on the LAN fetch order files: the machine's LAN address. */
  const assetBaseUrl: string = app.node.tryGetContext('assetBaseUrl') || process.env.SITE_ASSET_BASE_URL || `http://${HOST}:${ASSET_PORT}`;

  /** Turns on OAuth sign-in for MCP clients at /mcp: the address the dashboard is reached at. */
  const oauthIssuer: string | undefined = app.node.tryGetContext('oauthIssuer') || process.env.SITE_OAUTH_ISSUER || undefined;

  /** Runs the mock floor beside the app and provisions its machines at start, for a site with no real machines. */
  const mockFloor = flag('mockFloor', app.node.tryGetContext('mockFloor') ?? process.env.SITE_MOCK_FLOOR);

  /** How long a mock print runs: long enough to pause, send home or photograph a printer mid-print. */
  const mockPrintSeconds = wholeNumber('mockPrintSeconds', app.node.tryGetContext('mockPrintSeconds') ?? process.env.SITE_MOCK_PRINT_SECONDS ?? 120, 1, 86_400);

  /** How many printers the mock floor puts on each of its two lines. */
  const mockPrintersPerLine = wholeNumber('mockPrintersPerLine', app.node.tryGetContext('mockPrintersPerLine') ?? process.env.SITE_MOCK_PRINTERS_PER_LINE ?? 4, 1, 99);

  /** Directory on the machine that holds the files of claimed orders. */
  const workHostPath: string = app.node.tryGetContext('workHostPath') || `/var/lib/${projectSlug}/work`;

  const adminUser: string = app.node.tryGetContext('adminUser') || 'superadmin';
  const dbName: string = app.node.tryGetContext('dbName') || 'longtail';
  const dbUsername: string = app.node.tryGetContext('dbUsername') || 'postgres';
  const memoryReservationMiB = wholeNumber('memoryReservationMiB', app.node.tryGetContext('memoryReservationMiB') ?? 1024, 256, 65_536);

  /** Backups move to Glacier Instant Retrieval after this many days. */
  const backupTransitionDays = wholeNumber('backupTransitionDays', app.node.tryGetContext('backupTransitionDays') ?? 30, 1, 3650);

  /** Backups are deleted after this many days. */
  const backupExpirationDays = wholeNumber('backupExpirationDays', app.node.tryGetContext('backupExpirationDays') ?? 365, 2, 3650);
  if (backupExpirationDays <= backupTransitionDays) {
    throw new Error(`backupExpirationDays (${backupExpirationDays}) must be greater than backupTransitionDays (${backupTransitionDays})`);
  }

  const logRetentionDays = wholeNumber('logRetentionDays', app.node.tryGetContext('logRetentionDays') ?? 30, 1, 3653);

  /** Hours with no log line from the machine before the alarm fires. */
  const silenceHours = wholeNumber('silenceHours', app.node.tryGetContext('silenceHours') ?? 3, 1, 168);

  /** Receives the silence alarm when set. */
  const alarmEmail: string | undefined = app.node.tryGetContext('alarmEmail') || process.env.SITE_ALARM_EMAIL || undefined;

  return {
    projectName,
    projectSlug,
    cloudUrl,
    imageTag,
    desiredCount,
    siteId,
    nodeId,
    dbosAppVersion,
    assetBaseUrl: assetBaseUrl.replace(/\/+$/, ''),
    oauthIssuer: oauthIssuer?.replace(/\/+$/, ''),
    mockFloor,
    mockPrintSeconds,
    mockPrintersPerLine,
    workHostPath,
    adminUser,
    dbName,
    dbUsername,
    memoryReservationMiB,
    backupTransitionDays,
    backupExpirationDays,
    logRetentionDays,
    silenceHours,
    alarmEmail,

    stackName: (suffix: string) => `${projectName}-${suffix}`,
    logGroup: (stream: LogStream) => `/site/${projectSlug}/${stream}`,
    secretName: (name: string) => `${projectName}/${name}`,
    bucketName: (account: string, region: string) => `${projectSlug}-backups-${account}-${region}`,

    postgresHost: HOST,
    natsUrl: `nats://${HOST}:${NATS_PORT}`,
    natsWsUrl: `ws://${HOST}:${NATS_WS_PORT}`,
    mqttUrl: `mqtt://${HOST}:${MQTT_PORT}`,
    instanceRoleName: `${projectName}-InstanceRole`,
    deployRoleName: `${projectName}-GithubActionsDeployRole`,
  };
}

export type DeployConfig = ReturnType<typeof loadConfig>;

/** A value from CDK context or the environment; throws when neither is set. */
function required(app: cdk.App, contextKey: string, envKey: string): string {
  const value = app.node.tryGetContext(contextKey) || process.env[envKey];
  if (!value) throw new Error(`Missing ${contextKey}: pass -c ${contextKey}=... or set ${envKey}`);
  return value;
}

function flag(name: string, raw: unknown): boolean {
  if (raw === undefined || raw === '' || raw === false || raw === 'false') return false;
  if (raw === true || raw === 'true') return true;
  throw new Error(`${name} must be true or false, got "${raw}"`);
}

function wholeNumber(name: string, raw: unknown, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}, got "${raw}"`);
  }
  return value;
}
