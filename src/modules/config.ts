import { CLOUD_ROLE, FLOOR, LINE_DEFAULT, PRINTERS_PER_LINE_DEFAULT, PRINTERS_PER_LINE_MAX, TOPIC_ROOT_DEFAULT, type FloorName } from './constants';

type Env = NodeJS.ProcessEnv;

export function envStr(env: Env, name: string, fallback: string): string {
  return env[name] || fallback;
}

export function envInt(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value)) throw new Error(`${name} must be an integer, got "${raw}"`);
  return value;
}

export function envRequired(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function envPositive(env: Env, name: string, fallback: number): number {
  const value = envInt(env, name, fallback);
  if (value <= 0) throw new Error(`${name} must be greater than 0, got "${value}"`);
  return value;
}

/** How many printers each line of the mock floor holds. */
export function printersPerLine(env: Env = process.env): number {
  const count = envPositive(env, 'PRINTERS_PER_LINE', PRINTERS_PER_LINE_DEFAULT);
  if (count > PRINTERS_PER_LINE_MAX) throw new Error(`PRINTERS_PER_LINE must be at most ${PRINTERS_PER_LINE_MAX}, got "${count}"`);
  return count;
}

/** The lines the site runs (LINES, line-01 when unset): a sales order is made only on one of them. */
export function siteLines(env: Env = process.env): string[] {
  return envStr(env, 'LINES', LINE_DEFAULT).split(',').map((line) => line.trim()).filter(Boolean);
}

/**
 * The topic roots: the line spec's (MACHINE_TOPIC_ROOT, the root the machines
 * publish under, such as `acme/v1`) and the one the device bridge carries the printers under
 * (PRINTER_TOPIC_ROOT), which is the site's own layout, not a vendor wire.
 */
export interface TopicRoots { spec: string; printer: string }

export function topicRoots(env: Env = process.env): TopicRoots {
  return { spec: envStr(env, 'MACHINE_TOPIC_ROOT', TOPIC_ROOT_DEFAULT), printer: envStr(env, 'PRINTER_TOPIC_ROOT', TOPIC_ROOT_DEFAULT) };
}

export function envFloor(env: Env): FloorName | undefined {
  const raw = env.SITE_FLOOR;
  if (!raw) return undefined;
  const floors: string[] = Object.values(FLOOR);
  if (!floors.includes(raw)) throw new Error(`SITE_FLOOR must be one of ${floors.join(', ')}, got "${raw}"`);
  return raw as FloorName;
}

export interface CloudConfig {
  url: string;
  /** The site's bot on the cloud: its key and its id. */
  credentials: { apiKey: string; botId: string };
  timeoutMs: number;
  /** Longest one file may take to arrive. */
  downloadTimeoutMs: number;
  /** Retries inside one call; a longer outage is the caller's next pass. */
  retry: { retries: number; baseDelayMs: number; maxDelayMs: number };
}

/** The site's MQTT listener, as every client that is not a gateway reaches it. */
export interface MachineMqttConfig {
  url: string;
  /** 4 is MQTT 3.1.1, 5 is MQTT 5. */
  protocolVersion: 4 | 5;
  /** `{clientId}` stands for the client's own id. */
  username?: string;
  password?: string;
  /** TLS files; `{clientId}` in a path picks each client's own certificate. */
  caFile?: string;
  certFile?: string;
  keyFile?: string;
}

const MQTT_PROTOCOL_DEFAULT = 4;

/** Reads the same variables the gateways do, so every client of the site speaks one protocol with one login. */
export function loadMachineMqtt(env: Env = process.env): MachineMqttConfig {
  const protocolVersion = envInt(env, 'MACHINE_MQTT_PROTOCOL', MQTT_PROTOCOL_DEFAULT);
  if (protocolVersion !== 4 && protocolVersion !== 5) throw new Error(`MACHINE_MQTT_PROTOCOL must be 4 or 5, got "${protocolVersion}"`);
  return {
    url: envRequired(env, 'MACHINE_MQTT_URL'),
    protocolVersion,
    username: env.MACHINE_MQTT_USERNAME || undefined,
    password: env.MACHINE_MQTT_PASSWORD || undefined,
    caFile: env.MACHINE_MQTT_CA || undefined,
    certFile: env.MACHINE_MQTT_CERT || undefined,
    keyFile: env.MACHINE_MQTT_KEY || undefined,
  };
}

/** The mock floor's conveyor: the broker its stations listen on, and how long a plate rides to its station. */
export interface ConveyorConfig {
  mqtt: MachineMqttConfig;
  minAgeSeconds: number;
}

/** A site playing the mock floor delivers plates to its stations; a real site's plates, or a simulator's, ride a real conveyor. */
function envConveyor(env: Env, floor: FloorName | undefined): ConveyorConfig | undefined {
  if (floor !== FLOOR.TUTORIAL) return undefined;
  const minAgeSeconds = envInt(env, 'CONVEYOR_MIN_AGE_SECONDS', 30);
  if (minAgeSeconds < 0) throw new Error(`CONVEYOR_MIN_AGE_SECONDS must be 0 or more, got "${minAgeSeconds}"`);
  return { mqtt: loadMachineMqtt(env), minAgeSeconds };
}

export interface AppConfig {
  port: number;
  admin: { user: string; password?: string; email?: string };
  /** The password the demo people sign in with. Unset, they are members who cannot sign in. */
  people: { password?: string };
  jwtSecret?: string;
  database: { connectionString?: string; host: string; port: number; user: string; password: string; database: string };
  nats?: { url: string; wsProxy?: string; token?: string };
  dbos: { name: string; executorId: string; appVersion: string; systemDatabaseUrl?: string };
  cloud: CloudConfig;
  intake: { role: string; claimMinutes: number; batch: number };
  /** Where claimed orders keep their files, and where machines fetch them. */
  assets: { workDir: string; port: number; baseUrl: string };
  /** The site every machine and fleet is declared under. */
  siteId: string;
  /** This node of the site; unique on each node of a site that runs on several. */
  nodeId: string;
  /** The line spec: the site's time zone, and the share its machines read job files from. */
  line: { timezone: string; share: { host: string; name: string } };
  /** The manufacturing lines a sales order can be made on: each groups printers with the stations after them. */
  lines: string[];
  /** The floor whose machines the site provisions at start. Unset, machines are provisioned on request. */
  floor?: FloorName;
  /** The file that declares the floor's machines, with SITE_FLOOR=file. */
  floorFile?: string;
  /** The mock floor's conveyor, set with the floor. */
  conveyor?: ConveyorConfig;
  /** What a print asks of a printer, and how long a print may take. */
  print: { model: string; filament: string; timeout: string };
  /** How long one gantry move may take. */
  gantry: { moveTimeout: string };
  /** Wait between attempts to report an outcome while the cloud is unreachable. */
  report: { baseSeconds: number; capSeconds: number };
  /** The label printer by the manual line's printers, as `host:port`. Unset, bag labels go to the log. */
  labelPrinter?: string;
}

export function loadConfig(env: Env = process.env): AppConfig {
  const assetPort = envPositive(env, 'ASSET_PORT', 3001);
  const report = { baseSeconds: envPositive(env, 'REPORT_RETRY_BASE_SECONDS', 5), capSeconds: envPositive(env, 'REPORT_RETRY_CAP_SECONDS', 300) };
  if (report.capSeconds < report.baseSeconds) {
    throw new Error(`REPORT_RETRY_CAP_SECONDS (${report.capSeconds}) must be at least REPORT_RETRY_BASE_SECONDS (${report.baseSeconds})`);
  }
  const siteId = envStr(env, 'SITE_ID', 'site-1');
  const nodeId = envStr(env, 'NODE_ID', 'node-1');
  return {
    port: envInt(env, 'PORT', 3000),
    admin: {
      user: envStr(env, 'LT_ADMIN_USER', 'superadmin'),
      password: env.LT_ADMIN_PASSWORD || undefined,
      email: env.LT_ADMIN_EMAIL || undefined,
    },
    people: { password: env.PEOPLE_PASSWORD || undefined },
    jwtSecret: env.JWT_SECRET || undefined,
    database: {
      connectionString: env.DATABASE_URL || undefined,
      host: envStr(env, 'POSTGRES_HOST', 'localhost'),
      port: envInt(env, 'POSTGRES_PORT', 5432),
      user: envStr(env, 'POSTGRES_USER', 'postgres'),
      password: envStr(env, 'POSTGRES_PASSWORD', 'password'),
      database: envStr(env, 'POSTGRES_DB', 'longtail'),
    },
    nats: env.NATS_URL
      ? { url: env.NATS_URL, wsProxy: env.NATS_WS_TARGET || undefined, token: env.NATS_TOKEN || undefined }
      : undefined,
    dbos: {
      name: envStr(env, 'DBOS_APP_NAME', 'long-tail-dbos-onprem'),
      // One executor per node: it recovers its own runs, and a live node takes over a stopped node's.
      executorId: envStr(env, 'DBOS__VMID', `${siteId}-${nodeId}`),
      appVersion: envStr(env, 'DBOS__APPVERSION', 'onprem-v1'),
      systemDatabaseUrl: env.DBOS_SYSTEM_DATABASE_URL || undefined,
    },
    cloud: {
      url: envRequired(env, 'CLOUD_URL').replace(/\/+$/, ''),
      credentials: { apiKey: envRequired(env, 'CLOUD_API_KEY'), botId: envRequired(env, 'CLOUD_BOT_ID') },
      timeoutMs: envPositive(env, 'CLOUD_TIMEOUT_MS', 15_000),
      downloadTimeoutMs: envPositive(env, 'CLOUD_DOWNLOAD_TIMEOUT_MS', 600_000),
      retry: {
        retries: envInt(env, 'CLOUD_MAX_RETRIES', 2),
        baseDelayMs: envPositive(env, 'CLOUD_RETRY_BASE_MS', 500),
        maxDelayMs: envPositive(env, 'CLOUD_RETRY_MAX_MS', 5_000),
      },
    },
    intake: {
      role: envStr(env, 'INTAKE_ROLE', CLOUD_ROLE.MANUFACTURING),
      claimMinutes: envPositive(env, 'INTAKE_CLAIM_MINUTES', 10_080),
      batch: envPositive(env, 'INTAKE_BATCH', 5),
    },
    assets: {
      workDir: envStr(env, 'WORK_DIR', './work'),
      port: assetPort,
      baseUrl: envStr(env, 'ASSET_BASE_URL', `http://localhost:${assetPort}`).replace(/\/+$/, ''),
    },
    siteId,
    nodeId,
    line: {
      timezone: envStr(env, 'SITE_TIMEZONE', 'America/Chicago'),
      share: { host: envStr(env, 'SHARE_HOST', 'site-1'), name: envStr(env, 'SHARE_NAME', 'manufacturing') },
    },
    lines: siteLines(env),
    floor: envFloor(env),
    ...(envFloor(env) === FLOOR.FILE ? { floorFile: envRequired(env, 'SITE_FLOOR_FILE') } : {}),
    conveyor: envConveyor(env, envFloor(env)),
    print: {
      model: envStr(env, 'PRINT_MODEL', 'P1S'),
      filament: envStr(env, 'PRINT_FILAMENT', 'PLA'),
      timeout: envStr(env, 'PRINT_TIMEOUT', '4h'),
    },
    gantry: { moveTimeout: envStr(env, 'GANTRY_TIMEOUT', '10m') },
    report,
    labelPrinter: env.LABEL_PRINTER || undefined,
  };
}

/** DBOS keeps its system tables in the same Postgres database as Long Tail unless DBOS_SYSTEM_DATABASE_URL names another. */
export function dbosSystemDatabaseUrl(config: AppConfig): string {
  if (config.dbos.systemDatabaseUrl) return config.dbos.systemDatabaseUrl;
  if (config.database.connectionString) return config.database.connectionString;
  const { user, password, host, port, database } = config.database;
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`;
}
