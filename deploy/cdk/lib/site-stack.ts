import * as cdk from 'aws-cdk-lib';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';

import { ASSET_PORT, CONTAINER_PORT, MQTT_PROTOCOL, MQTT_USERNAME, POSTGRES_PORT, type DeployConfig } from './config';
import { CLOUD_BOT_FIELD } from './storage-stack';

const LAUNCH_TYPE = 'EXTERNAL';
const SERVICE_NAME = 'app';
const WORK_VOLUME = 'work';
const WORK_CONTAINER_PATH = '/work';
const LOG_BUFFER = cdk.Size.mebibytes(25);
const MOCK_FLOOR = {
  NAME: 'mock-floor',
  COMMAND: ['node', 'build/mock/main.js'],
  MEMORY_MIB: 128,
  /** Each mock printer holds its own broker and SD card server. */
  MEMORY_MIB_PER_PRINTER: 4,
  FLOOR: 'tutorial',
  /** The tutorial floor's two lines: automated and manual. */
  LINES: 'line-01,line-02',
  STATION_SECONDS: '3',
  /** Each mock printer serves its SD card on its own port of the machine; the access code is the mock's, not a real printer's. */
  PRINTER_HOSTS: '*:127.0.0.1',
  PRINTER_FTPS_PORTS: '*:9900+',
  /** Each mock printer hosts its own MQTT broker over TLS, as a P1S does, on a base port plus its number: p1s-07 on 8807. */
  PRINTER_MQTT_PORTS: '*:8800+',
  PRINTER_CODES: '*:mock-printer',
  /** The stations read job files from the share in site-services on the same machine; the login is the mock\'s. */
  SHARE_HOSTS: '*:127.0.0.1',
  SHARE_USER: 'line',
  SHARE_PASSWORD: 'mock-share',
} as const;

export interface SiteStackProps extends cdk.StackProps {
  repository: ecr.IRepository;
  backupBucket: s3.IBucket;
  logGroups: logs.ILogGroup[];
  /** Where the task's containers write their logs. */
  appLogGroup: logs.ILogGroup;
  jwtSecret: secretsmanager.ISecret;
  adminPasswordSecret: secretsmanager.ISecret;
  natsTokenSecret: secretsmanager.ISecret;
  postgresPasswordSecret: secretsmanager.ISecret;
  cloudBotSecret: secretsmanager.ISecret;
  config: DeployConfig;
}

/**
 * The site as ECS sees it: a cluster the machine registers into through
 * Systems Manager, the role the machine holds, and the app as one service on
 * that machine. The app shares the machine's network, where Postgres and
 * NATS listen.
 */
export class SiteStack extends cdk.Stack {
  public readonly instanceRole: iam.Role;

  constructor(scope: Construct, id: string, props: SiteStackProps) {
    super(scope, id, props);

    const { config } = props;
    const secrets = [props.jwtSecret, props.adminPasswordSecret, props.natsTokenSecret, props.postgresPasswordSecret, props.cloudBotSecret];

    const cluster = new ecs.CfnCluster(this, 'Cluster', { clusterName: config.projectSlug });

    // --- Role the machine holds once registered ---

    this.instanceRole = new iam.Role(this, 'InstanceRole', {
      roleName: config.instanceRoleName,
      assumedBy: new iam.ServicePrincipal('ssm.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore'),
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonEC2ContainerServiceforEC2Role'),
      ],
    });
    props.repository.grantPull(this.instanceRole);
    props.backupBucket.grantReadWrite(this.instanceRole);
    for (const secret of secrets) secret.grantRead(this.instanceRole);
    for (const logGroup of props.logGroups) logGroup.grantWrite(this.instanceRole);

    // --- App ---

    const taskDefinition = new ecs.ExternalTaskDefinition(this, 'AppTaskDef', {
      family: `${config.projectSlug}-${SERVICE_NAME}`,
      networkMode: ecs.NetworkMode.HOST,
    });
    taskDefinition.addVolume({ name: WORK_VOLUME, host: { sourcePath: config.workHostPath } });

    // Non-blocking: a container keeps running while the link is down, and lines past the buffer are dropped.
    const logTo = (streamPrefix: string) => ecs.LogDrivers.awsLogs({
      logGroup: props.appLogGroup,
      streamPrefix,
      mode: ecs.AwsLogDriverMode.NON_BLOCKING,
      maxBufferSize: LOG_BUFFER,
    });

    const image = ecs.ContainerImage.fromEcrRepository(props.repository, config.imageTag);
    const container = taskDefinition.addContainer(SERVICE_NAME, {
      image,
      memoryReservationMiB: config.memoryReservationMiB,
      portMappings: [{ containerPort: CONTAINER_PORT }, { containerPort: ASSET_PORT }],
      environment: {
        PORT: String(CONTAINER_PORT),
        LT_BASE_URL: `http://localhost:${CONTAINER_PORT}`,
        LT_ADMIN_USER: config.adminUser,
        POSTGRES_HOST: config.postgresHost,
        POSTGRES_PORT: String(POSTGRES_PORT),
        POSTGRES_USER: config.dbUsername,
        POSTGRES_DB: config.dbName,
        NATS_URL: config.natsUrl,
        NATS_WS_TARGET: config.natsWsUrl,
        SITE_ID: config.siteId,
        NODE_ID: config.nodeId,
        DBOS__APPVERSION: config.dbosAppVersion,
        CLOUD_URL: config.cloudUrl,
        WORK_DIR: WORK_CONTAINER_PATH,
        ASSET_PORT: String(ASSET_PORT),
        ASSET_BASE_URL: config.assetBaseUrl,
        MACHINE_TRANSPORT: 'mqtt',
        MACHINE_MQTT_URL: config.mqttUrl,
        MACHINE_MQTT_PROTOCOL: MQTT_PROTOCOL,
        MACHINE_MQTT_USERNAME: MQTT_USERNAME,
        // The line spec confirms each event with its own receipt as soon as the site has saved it.
        MACHINE_RECEIPT_DELAY_MS: '0',
        // Broker status is display only; a pass, recovery or backoff still writes at once.
        LT_BROKER_STATUS_GAP_MS: '60000',
        ...(config.oauthIssuer ? { LT_OAUTH_ISSUER: config.oauthIssuer } : {}),
        ...(config.mockFloor
          ? {
            SITE_FLOOR: MOCK_FLOOR.FLOOR, LINES: MOCK_FLOOR.LINES, PRINTERS_PER_LINE: String(config.mockPrintersPerLine),
            BAMBU_HOSTS: MOCK_FLOOR.PRINTER_HOSTS, BAMBU_FTPS_PORTS: MOCK_FLOOR.PRINTER_FTPS_PORTS,
            BAMBU_MQTT_PORTS: MOCK_FLOOR.PRINTER_MQTT_PORTS, BAMBU_ACCESS_CODES: MOCK_FLOOR.PRINTER_CODES,
          }
          : {}),
      },
      secrets: {
        JWT_SECRET: ecs.Secret.fromSecretsManager(props.jwtSecret),
        LT_ADMIN_PASSWORD: ecs.Secret.fromSecretsManager(props.adminPasswordSecret),
        NATS_TOKEN: ecs.Secret.fromSecretsManager(props.natsTokenSecret),
        MACHINE_MQTT_PASSWORD: ecs.Secret.fromSecretsManager(props.natsTokenSecret),
        POSTGRES_PASSWORD: ecs.Secret.fromSecretsManager(props.postgresPasswordSecret),
        CLOUD_API_KEY: ecs.Secret.fromSecretsManager(props.cloudBotSecret, CLOUD_BOT_FIELD.API_KEY),
        CLOUD_BOT_ID: ecs.Secret.fromSecretsManager(props.cloudBotSecret, CLOUD_BOT_FIELD.BOT_ID),
      },
      logging: logTo(SERVICE_NAME),
      // The agent restarts the app on the machine, with no call to AWS.
      enableRestartPolicy: true,
      stopTimeout: cdk.Duration.seconds(60),
    });
    container.addMountPoints({ sourceVolume: WORK_VOLUME, containerPath: WORK_CONTAINER_PATH, readOnly: false });

    // The mock floor plays the machines from the same image as the app, so a release moves both.
    if (config.mockFloor) {
      taskDefinition.addContainer(MOCK_FLOOR.NAME, {
        image,
        essential: false,
        memoryReservationMiB: MOCK_FLOOR.MEMORY_MIB + MOCK_FLOOR.MEMORY_MIB_PER_PRINTER * 2 * config.mockPrintersPerLine,
        command: [...MOCK_FLOOR.COMMAND],
        environment: {
          SITE_ID: config.siteId,
          MACHINE_MQTT_URL: config.mqttUrl,
          MACHINE_MQTT_PROTOCOL: MQTT_PROTOCOL,
          MACHINE_MQTT_USERNAME: MQTT_USERNAME,
          PRINT_SECONDS: String(config.mockPrintSeconds),
          PRINTERS_PER_LINE: String(config.mockPrintersPerLine),
          STATION_SECONDS: MOCK_FLOOR.STATION_SECONDS,
          BAMBU_FTPS_PORTS: MOCK_FLOOR.PRINTER_FTPS_PORTS,
          BAMBU_MQTT_PORTS: MOCK_FLOOR.PRINTER_MQTT_PORTS,
          BAMBU_ACCESS_CODES: MOCK_FLOOR.PRINTER_CODES,
          SHARE_HOSTS: MOCK_FLOOR.SHARE_HOSTS,
          SHARE_USER: MOCK_FLOOR.SHARE_USER,
          SHARE_PASSWORD: MOCK_FLOOR.SHARE_PASSWORD,
        },
        secrets: { MACHINE_MQTT_PASSWORD: ecs.Secret.fromSecretsManager(props.natsTokenSecret) },
        logging: logTo(MOCK_FLOOR.NAME),
        enableRestartPolicy: true,
      });
    }

    // One machine with fixed ports: a deploy stops the running task, then starts the next.
    const service = new ecs.CfnService(this, 'AppService', {
      serviceName: SERVICE_NAME,
      cluster: cluster.ref,
      taskDefinition: taskDefinition.taskDefinitionArn,
      launchType: LAUNCH_TYPE,
      desiredCount: config.desiredCount,
      deploymentConfiguration: {
        minimumHealthyPercent: 0,
        maximumPercent: 100,
        deploymentCircuitBreaker: { enable: true, rollback: true },
      },
    });

    // --- Outputs ---

    new cdk.CfnOutput(this, 'ClusterName', { value: cluster.ref });
    new cdk.CfnOutput(this, 'ServiceName', { value: service.attrName });
    new cdk.CfnOutput(this, 'InstanceRoleName', { value: this.instanceRole.roleName });
  }
}
