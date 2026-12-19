// Plain values only: workflows, services and tests all import from here.

export const ROLE = {
  /** The printers' own role: their twins' watches and the jobs sent to them. */
  PRINTER: 'printer',
  /** The gantry's own role: its twin's watch and the moves asked of it. */
  GANTRY: 'gantry',
  /** The stations' own role: their twins' watches, their requests and notices. */
  STATION: 'station',
  /** Sales orders and units that need printers: the prioritizing broker reserves them, all or none, on one line. */
  PRIORITIZING: 'prioritizing',
  /** Units that need a frame printed on their reserved printer. The printing broker starts the print. */
  PRINTING: 'printing',
  /** Orders whose plate needs its cover glued and laminated on. */
  COVERING: 'covering',
  /** Orders whose plate needs its part trimmed to its outline. */
  TRIMMING: 'trimming',
  /** Units on the automated line a person decides the next step for. */
  AUTOMATED_REVIEWING: 'automated-reviewing',
  /** Sets on the manual line a person decides the next step for. */
  MANUAL_REVIEWING: 'manual-reviewing',
  /** Manual line: sets whose frames need their hinges and bridge glued by hand. */
  GLUING: 'hand-gluing',
  /** Manual line: sets whose frames need trimming by hand. */
  HAND_TRIMMING: 'hand-trimming',
  /** Manual line: sets that need their final inspection by hand. */
  QUALITY_INSPECTING: 'hand-inspecting',
  /** Printers that need a blank plate. */
  PLATING: 'plating',
  /** Automated line: printers whose printed plate needs lifting off. */
  HARVESTING: 'harvesting',
  /** Manual line: a set whose frames are all printed, harvested into its bag by one person in one walk. */
  BATCH_HARVESTING: 'batch-harvesting',
  /** Manual line: one printed frame on its printer, waiting for the harvester's verdict on the frame and the printer. */
  PRINT_HARVESTING: 'print-harvesting',
  /** Printers a person services. */
  PRINT_SERVICING: 'print-servicing',
  /** The gantry, when a person services it. */
  GANTRY_SERVICING: 'gantry-servicing',
  /** A station stopped on a fatal alarm, until a person signs it back. */
  STATION_SERVICING: 'station-servicing',
  /** One unit at final inspection: scanned into its sales order's bag, or rejected back upstream. */
  PACKAGING: 'packaging',
  /** One sales order's bag, collecting its accepted units. */
  COLLATING: 'collating',
  /** People who decide a sales order the cloud stopped waiting for. */
  SHIFT_LEAD: 'shift-lead',
  /** Trials running on the mock floor: each holds its program until its sales order is bagged. */
  TRIALS: 'trials',
} as const;

/** The cloud queue this site claims its orders from. */
export const CLOUD_ROLE = { MANUFACTURING: 'manufacturing' } as const;

export const ROLE_TYPE = { SUPERADMIN: 'superadmin', MEMBER: 'member' } as const;
export const ROLE_SCOPE = { ALL: 'all', NONE: 'none' } as const;

export const ESCALATION_TYPE = {
  ROLLUP: 'rollup',
  DEMAND: 'demand',
  REPORT_CLOSED: 'report-closed',
  TRIAL: 'trial',
} as const;

export const ESCALATION_SUBTYPE = {
  PRINTING: 'printing',
  UNLOAD: 'unload',
  EXIT: 'exit',
  PACKAGING: 'packaging',
  COLLATING: 'collating',
  /** A sales order's first reservation, one printer per unit. */
  SALES_ORDER: 'sales-order',
  /** One unit's later reservation: a reprint, or a reservation that lapsed. */
  UNIT: 'unit',
  /** A manual line's set: every frame of one sales order, travelling in one bag. */
  BAG: 'bag',
} as const;

export const ESCALATION_STATUS = {
  PENDING: 'pending',
  RESOLVED: 'resolved',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
} as const;

/** How the files of a cloud order are named in `files[].as`. */
export const ASSET = { FRAME: 'frame', PRESCRIPTION: 'prescription' } as const;
export type AssetAlias = typeof ASSET[keyof typeof ASSET];

export const BOT = {
  /** Opens the waits the site's workflows park on. */
  WORKFLOWS: 'dbos-workflows',
} as const;

export const WORKFLOW = {
  SALES_ORDER_PIPELINE: 'salesOrderPipeline',
  ORDER_PIPELINE: 'orderPipeline',
  MANUAL_ORDER: 'manualOrder',
  MANUAL_PRINT: 'manualPrint',
  PROVISION_MACHINE: 'provisionMachine',
  PRINTER_TWIN: 'printerTwin',
  GANTRY_TWIN: 'gantryTwin',
  STATION_TWIN: 'stationTwin',
  PLATE_IN: 'plateIn',
  PLATE_OUT: 'plateOut',
  PLATE_NOTE: 'plateNote',
  FLOOR_TRIAL: 'floorTrial',
  FLOOR_TRIAL_SUITE: 'floorTrialSuite',
  MATERIAL_IN: 'materialIn',
  MATERIAL_OUT: 'materialOut',
  REGISTER_LINER: 'registerLiner',
  GANTRY_UNLOAD: 'gantryUnload',
  GANTRY_EXIT: 'gantryExit',
  GANTRY_STATE: 'gantryState',
} as const;

/** Handlers the station codec names on a scan or a closing report: taken in place, parked as a workflow when they cannot be. */
export const HANDLER = {
  PLATE_IN: 'plateIn',
  PLATE_OUT: 'plateOut',
  MATERIAL_IN: 'materialIn',
  MATERIAL_OUT: 'materialOut',
  GANTRY_UNLOAD: 'gantryUnload',
  GANTRY_EXIT: 'gantryExit',
  GANTRY_STATE: 'gantryState',
} as const;

/** The printed plates each gantry holds in its nest until it sets them on the outfeed, one entry per gantry. */
export const GANTRY_NESTS = 'gantry-nests';

/**
 * Glue: the prep station registers each liner with its batch in `glue-liners`
 * (one entry per liner), and the site keeps what each station has loaded, by
 * bay, in `glue-bays` (one entry per station).
 */
export const GLUE = { LINERS: 'glue-liners', BAYS: 'glue-bays', MATERIAL: 'GLUE', UNIT: 'g' } as const;
/** How long mixed glue stays good when the prep station names no expiry. */
export const GLUE_POT_LIFE_HOURS = 24;

/**
 * The one action the gantry is sent at a time: unload a printed plate onto the
 * outfeed and seat a blank one in the same visit, or seat a blank plate on a
 * bare bed.
 */
export const GANTRY_MOVE = { UNLOAD: 'UNLOAD', LOAD: 'LOAD' } as const;
export type GantryMove = typeof GANTRY_MOVE[keyof typeof GANTRY_MOVE];
/** The stage that ends a gantry action: a plate placed and read, or an unload that left the bed bare. */
export const GANTRY_STAGE = { PLACED: 'placed', BARE: 'bare' } as const;
/** The alarms a gantry raises against an action, carrying its `action_id`: a jam, and a bed with no part (CR-17). */
export const GANTRY_ALARM = { JAM: 'GANTRY-JAM', NO_PART: 'GANTRY-NO-PART' } as const;
/** Why an action failed: no plate where one was to be picked, the gantry gave no code, or the gantry never took the action. */
export const GANTRY_FAIL = { NO_PART_ON_BED: 'no-part-on-bed', MOVE_FAILED: 'gantry-move-failed', ACTION_LOST: 'gantry-action-lost' } as const;
/** A failure the gantry found at the printer: the printer needs a person and the gantry carries on. */
export const isFaultAtPrinter = (code: string | null | undefined): boolean => code === GANTRY_FAIL.NO_PART_ON_BED;
/** A failure that leaves the gantry sound: the printer asks again and the gantry waits for the next stop. */
export const isGantrySound = (code: string | null | undefined): boolean => isFaultAtPrinter(code) || code === GANTRY_FAIL.ACTION_LOST;
/** The plate type a gantry handles when its definition names none: one plate type per gantry. */
export const PLATE_TYPE_DEFAULT = 'textured-pei';
/** The recipe a gantry action is sent under. */
export const GANTRY_RECIPE = 'move-plate';
/** What a printer is asked beyond the line protocol's control ops. */
/** What a person decides for a print a printer paused with an error. */
export const PRINT_ABOARD = { RESUME: 'resume', LOST: 'lost' } as const;
export type PrintAboard = typeof PRINT_ABOARD[keyof typeof PRINT_ABOARD];

/** What a person can ask of a printer from its row: stop and leave the pool, or hold a print for inspection. */
export const PRINTER_ACTION = { SEND_HOME: 'send-home', PAUSE: 'pause' } as const;
export type PrinterAction = typeof PRINTER_ACTION[keyof typeof PRINTER_ACTION];

/** Why a person sent a printer home or paused it. */
/** The reason a person picks when no other fits; their own words go with it. */
export const OTHER_REASON = 'other';


/** What a person can ask of the gantry from its row. */
export const GANTRY_ACTION = { SEND_TO_SERVICING: 'send-to-servicing' } as const;

/** The gantry servicing code a person's action leaves: `sent-to-servicing:jam`. */
export const gantryActionCode = (reason?: string | null) => `sent-to-servicing:${reason || OTHER_REASON}`;

/** The servicing code a person's action leaves: `sent-home:spaghetti`, `paused:warping`. */
export const actionCode = (action: PrinterAction, reason?: string | null) =>
  `${action === PRINTER_ACTION.SEND_HOME ? 'sent-home' : 'paused'}:${reason || OTHER_REASON}`;
export const PRINTER_OP = { PRINT_SPEED: 'print-speed', CHAMBER_LIGHT: 'chamber-light' } as const;
export const PRINT_SPEED = { SILENT: 'silent', STANDARD: 'standard', SPORT: 'sport', LUDICROUS: 'ludicrous' } as const;
export type PrintSpeed = typeof PRINT_SPEED[keyof typeof PRINT_SPEED];
export const LIGHT_MODE = { ON: 'on', OFF: 'off' } as const;

/** The states a printer's twin watches it in. */
export const PRINTER_STATE = {
  /** No plate on the bed: the gantry is asked for one. */
  PLATING: 'plating',
  /** A blank plate on the bed: on offer to the printing broker. */
  IDLING: 'idling',
  PRINTING: 'printing',
  /** The frame is done; its plate waits for the gantry. */
  HARVESTING: 'harvesting',
  /** A person looks at it. */
  SERVICING: 'print-servicing',
  /** Unseen on the network, inside the grace period. */
  OFFLINE: 'offline',
} as const;
export type PrinterState = typeof PRINTER_STATE[keyof typeof PRINTER_STATE];

/** The states a station's twin watches it in: the gantry, the gluers, the trimmers. */
export const STATION_STATE = {
  RUNNING: 'running',
  /** Paused on an alarm that clears on its own. */
  SERVICING: 'servicing',
  /** Stopped on a fatal alarm: a person services it and signs it back. */
  FAULTED: 'station-servicing',
  OFFLINE: 'offline',
} as const;
export type StationState = typeof STATION_STATE[keyof typeof STATION_STATE];
export const TASK_QUEUE = 'manufacturing';

/** How one attempt to report an outcome to the cloud ended. */
export const REPORT_STATE = {
  RESOLVED: 'resolved',
  /** The cloud row ended some other way: expired, cancelled or resolved by someone else. */
  CLOSED: 'closed',
  /** The cloud refused the report; trying again will not change the answer. */
  REFUSED: 'refused',
  UNREACHABLE: 'unreachable',
} as const;
export type ReportState = typeof REPORT_STATE[keyof typeof REPORT_STATE];

export const ORDER_STATUS = {
  REPORTED: 'reported',
  CLOSED: 'closed',
  /** A trial's sales order told its trial. */
  TRIAL: 'trial',
} as const;
export type OrderStatus = typeof ORDER_STATUS[keyof typeof ORDER_STATUS];

/** How a unit's trip through a fleet ended. */
export const ROUTE_STATUS = { COMPLETE: 'complete', SCRAPPED: 'scrapped', REFUSED: 'refused' } as const;
export type RouteStatus = typeof ROUTE_STATUS[keyof typeof ROUTE_STATUS];

/** What ended an accumulating wait. */
export const TRIGGER = { COUNT: 'count', TIMEOUT: 'timeout', RESOLVE: 'resolve' } as const;

export const SCAN_SCHEME = {
  BADGE: 11,
  /** A unit at the pack bench: `12:0:T-8410-1`. */
  UNIT: 12,
  /** A sales order's bag: `14:0:S-1001`. */
  BAG: 14,
  PRINTER: 21,
  PLATE: 22,
} as const;

/** The floors a site can bring up at start. */
export const FLOOR = { TUTORIAL: 'tutorial', FILE: 'file' } as const;
export type FloorName = (typeof FLOOR)[keyof typeof FLOOR];
/** Printers on each line of the tutorial floor unless PRINTERS_PER_LINE says otherwise, and the most it takes. */
export const PRINTERS_PER_LINE_DEFAULT = 4;
export const PRINTERS_PER_LINE_MAX = 100;

export const WAIT_TIMEOUT = { OPERATOR: '7d', PACKAGE: '7d', COLLATE: '14d' } as const;

export const routeKey = {
  print: (orderId: string) => `${orderId}-print`,
  lens: (orderId: string) => `${orderId}-lens`,
};
/** One physical unit of an order: `T-8410-1` is the first copy of order T-8410. */
export const unitIdOf = (orderId: string, copy: number) => `${orderId}-${copy}`;
/** A unit's run, started by its sales order's run so starting it twice starts it once. */
export const unitWorkflowId = (salesOrderRunId: string, unitId: string) => `${salesOrderRunId}-${unitId}`;
/** The sales order's bag: the collating accumulator its accepted units join. */
export const collateKey = (salesOrderId: string) => `collate-${salesOrderId}`;
/** A sales order's reservation request: `prioritize-S-1001`. */
export const prioritizeKey = (salesOrderId: string) => `prioritize-${salesOrderId}`;
/** The run a story sales order is started under: its own id, so starting it twice starts it once. */
export const storyRunId = (salesOrderId: string) => `story-${salesOrderId}`;
/** The signal key the cloud gives the manufacturing wait of one sales order. */
export const manufacturingKey = (salesOrderId: string) => `manufacturing-${salesOrderId}`;
/** The job id a station reports one need's work under. */
export const processJobId = (needKey: string) => `pj-${needKey}`;
export const reportClosedKey = (escalationId: string) => `report-closed-${escalationId}`;
/** The run a trial's sales order is started under. */
export const trialRunId = (salesOrderId: string) => `trial-${salesOrderId}`;
/** The trial's own row, which its sales order resolves with its outcome. */
export const trialKey = (salesOrderId: string) => `trial-${salesOrderId}`;

export const LOG_EVENTS = {
  SITE_STARTED: 'site.started',
  SITE_STOPPED: 'site.stopped',
  DBOS_LAUNCHED: 'site.dbos.launched',
  DBOS_TOOK_OVER: 'site.dbos.took_over',
  DBOS_DUPLICATE_EXECUTOR: 'site.dbos.duplicate_executor',
  DBOS_HEARTBEAT_FAILED: 'site.dbos.heartbeat_failed',
  DBOS_TAKEOVER_FAILED: 'site.dbos.takeover_failed',
  DBOS_RESUMED_LOST: 'site.dbos.resumed_lost',
  DBOS_LOST_RUNS_FAILED: 'site.dbos.lost_runs_failed',
  FLOOR_PROVISIONED: 'site.floor.provisioned',
  FLOOR_LINERS_REGISTERED: 'site.floor.liners_registered',
  ASSETS_SERVING: 'site.assets.serving',
  PEOPLE_SEEDED: 'site.people.seeded',
  INTAKE_STARTED: 'site.intake.started',
  INTAKE_CLAIMED: 'site.intake.claimed',
  INTAKE_ORDER_STARTED: 'site.intake.order_started',
  INTAKE_ORDER_SKIPPED: 'site.intake.order_skipped',
  INTAKE_CLOUD_UNREACHABLE: 'site.intake.cloud_unreachable',
  INTAKE_FAILED: 'site.intake.failed',
  REPORT_UNREACHABLE: 'site.report.unreachable',
  REPORT_SETTLED: 'site.report.settled',
  LABEL_SENT: 'site.label.sent',
  LOOKUPS_PUBLISHED: 'site.lookups.published',
  SHUTDOWN_ERROR: 'site.shutdown.error',
  FATAL: 'site.fatal',
  MOCK_FLOOR_SKIPPED: 'mock.floor.skipped',
  PRINTER_ONLINE: 'printer.online',
  PRINTER_UNREACHABLE: 'printer.unreachable',
  PRINTER_READY_UNSENT: 'printer.ready_unsent',
  PRINTER_JOB_QUEUED: 'printer.job.queued',
  PRINTER_JOB_DONE: 'printer.job.done',
  PRINTER_JOB_FAILED: 'printer.job.failed',
  PRINTER_FILE_STAGED: 'printer.file.staged',
  PRINTER_FILE_STAGE_FAILED: 'printer.file.stage_failed',
  PRINTER_FILE_CLEARED: 'printer.file.cleared',
  PRINTER_FILE_CLEAR_FAILED: 'printer.file.clear_failed',
  STATION_ONLINE: 'station.online',
  STATION_JOB_QUEUED: 'station.job.queued',
  STATION_JOB_DONE: 'station.job.done',
  STATION_JOB_FAILED: 'station.job.failed',
  GANTRY_ONLINE: 'gantry.online',
  GANTRY_MOVE_STARTED: 'gantry.move.started',
  GANTRY_MOVE_DONE: 'gantry.move.done',
  GANTRY_MOVE_FAILED: 'gantry.move.failed',
  GANTRY_NEST_RELEASED: 'gantry.nest.released',
  GANTRY_NEST_REFILLED: 'gantry.nest.refilled',
  GANTRY_RESTARTED: 'gantry.restarted',
  GANTRY_NEST_SYNCED: 'gantry.nest.synced',
  GANTRY_NEST_STRANGER: 'gantry.nest.stranger',
  MACHINE_PROVISIONED: 'site.machine.provisioned',
  MACHINE_UPGRADED: 'site.machine.upgraded',
  MACHINE_CHANGED: 'site.machine.changed',
  FLEETS_RETIRED: 'site.fleets.retired',
  ACCOUNTS_RETIRED: 'site.accounts.retired',
  ROLES_RETIRED: 'site.roles.retired',
  CONVEYOR_MOVED: 'floor.conveyor.moved',
  MACHINE_POWERED_OFF: 'floor.machine.powered_off',
  MACHINE_POWERED_ON: 'floor.machine.powered_on',
  MACHINE_POWER_FAILED: 'floor.machine.power_failed',
  TWINS_STARTED: 'site.twins.started',
  MACHINE_ADDED: 'site.machine.added',
  MACHINE_ADD_FAILED: 'site.machine.add_failed',
  TWIN_FAILED: 'site.twin.failed',
  TWIN_RESTARTED: 'site.twin.restarted',
  TWIN_RESTART_SKIPPED: 'site.twin.restart_skipped',
  TWIN_RESTART_FAILED: 'site.twin.restart_failed',
  STORY_ORDER_STARTED: 'story.order.started',
  STORY_ORDER_PARKED: 'story.order.parked',
  STORY_ORDER_FINISHED: 'story.order.finished',
  STORY_DONE: 'story.done',
  STORY_FAILED: 'story.failed',
  TRIAL_STARTED: 'trial.started',
  TRIAL_FINISHED: 'trial.finished',
  TRIAL_PROGRAM_TAKEN: 'trial.program.taken',
  TRIAL_FAULT_STRUCK: 'trial.fault.struck',
  CREW_ACTED: 'trial.crew.acted',
  CREW_FAILED: 'trial.crew.failed',
} as const;
export type LogEvent = typeof LOG_EVENTS[keyof typeof LOG_EVENTS];

/** Why a failed twin was left down. */
export const TWIN_RESTART_SKIP = { FAILED_AGAIN: 'failed-again', STILL_RUNNING: 'still-running' } as const;

/** The site's cells: one fleet per kind of machine. A machine names the line it serves. */
export const FLEET = { PRINTER: 'printer', GANTRY: 'gantry', COVERER: 'coverer', TRIMMER: 'trimmer' } as const;
/** Roles the platform declares for itself. */
export const PLATFORM_ROLES = ['admin', 'superadmin', 'system', 'engineer'] as const;

export type FleetId = typeof FLEET[keyof typeof FLEET];

/** What a machine does, as its definition says it. A station's process is the role its work waits in. */
export const PROCESS = { PRINT: 'print', MOVE: 'move', COVERING: 'covering', TRIMMING: 'trimming' } as const;
export type StationProcess = typeof PROCESS.COVERING | typeof PROCESS.TRIMMING;

/** The fleet each station process forms. */
export const STATION_FLEET: Record<StationProcess, FleetId> = {
  [PROCESS.COVERING]: FLEET.COVERER,
  [PROCESS.TRIMMING]: FLEET.TRIMMER,
};

/** The station process a fleet works, or undefined for a fleet of printers or gantries. */
export const processOfFleet = (fleetId: string): StationProcess | undefined =>
  (Object.keys(STATION_FLEET) as StationProcess[]).find((process) => STATION_FLEET[process] === fleetId);

export const ROW_TYPE = { NEED: 'need', REVIEW: 'review', SERVICE: 'machine-service' } as const;

export const GANTRY_STATE = { WAITING: 'waiting', WORKING: 'working', SERVICING: 'gantry-servicing', OFFLINE: 'offline' } as const;
export type GantryState = typeof GANTRY_STATE[keyof typeof GANTRY_STATE];

/** How a need ended, as the machine or person that served it says. */
export const OUTCOME = {
  DONE: 'done',
  FAILED: 'failed',
  LOST: 'lost',
  /** The printer reserved for the unit was not held for it in time; the unit asks again. */
  UNRESERVED: 'unreserved',
  /** Final inspection turned the unit back upstream. */
  REJECTED: 'rejected',
} as const;
export type Outcome = typeof OUTCOME[keyof typeof OUTCOME];

/** What a gantry stop is for. */
export const STOP_KIND = { HARVEST: 'harvest', PLATE: 'plate' } as const;
export type StopKind = typeof STOP_KIND[keyof typeof STOP_KIND];

export const ORDER_STEP = {
  PRIORITIZING: 'prioritizing',
  PRINTING: 'printing',
  COVERING: 'covering',
  TRIMMING: 'trimming',
  PACKAGING: 'packaging',
  AUTOMATED_REVIEWING: 'automated-reviewing',
  /** Accepted and in its sales order's bag. */
  BAGGED: 'bagged',
} as const;
export type OrderStep = typeof ORDER_STEP[keyof typeof ORDER_STEP];

/** How long a reservation holds a line's printers for one demand. */
export const RESERVATION_MINUTES = 5;
/** The line a machine serves when its request names none, and the nozzle a printer carries. */
export const LINE_DEFAULT = 'line-01';

/** The topic root when MACHINE_TOPIC_ROOT or PRINTER_TOPIC_ROOT is unset. */
export const TOPIC_ROOT_DEFAULT = 'line/v1';
export const NOZZLE_DEFAULT = '0.4';
/** How long a printer keeps the order it prints: one week. */
export const PRINT_CLAIM_MINUTES = 10_080;
/** How long a station keeps the plate it works: one week. */
export const STATION_CLAIM_MINUTES = 10_080;
/** How long the gantry keeps the stop it is sent to. */
export const GANTRY_HOLD_MINUTES = 30;
/** How long the gantry holds a harvest whose plate is in its nest: until the plate's product_exit, which resolves it. */
export const GANTRY_NEST_HOLD_MINUTES = 24 * 60;
/** How long a printer or the gantry may stay offline before a person is asked to look at it. */
export const MACHINE_OFFLINE_GRACE = '1h';
/** Why a machine that stayed offline went to servicing. */
export const OFFLINE_CODE = 'offline';
/** Why a printer goes to servicing when a person cancels its harvest with an order aboard. */
export const HARVEST_CANCELLED_CODE = 'harvest-cancelled';
/** How often a running station's watch closes with its report. */
export const STATION_REPORT_EVERY = '1h';

export const ALARM_LEVEL = { PAUSED: 'warning', FATAL: 'critical' } as const;

export const BROKER = {
  PRIORITIZING: 'prioritizing',
  PRINTING: 'printing',
  GANTRY: 'gantry',
  INTAKE: 'intake',
  CONVEYOR: 'conveyor',
  /** The mock floor's crew: they pack, review and service for trials. */
  PACKING: 'packing',
  REVIEWING: 'reviewing',
  SERVICING: 'servicing',
  /** The manual line's crew: they harvest, glue, trim, inspect and review sets for trials. */
  MANUAL: 'manual',
} as const;

export const twinWorkflowId = (machineId: string, generation = 0) => `twin-${machineId}${generation ? `-g${generation}` : ''}`;

export const PLATE_ADMIT_ATTEMPTS = 10;
export const PLATE_ADMIT_WAIT_SECONDS = 2;
