import { Match } from 'aws-cdk-lib/assertions';

import { defineStacks } from '../lib/stacks';
import { createApp, synthStacks, templateOf, TEST_CLOUD_URL, TEST_ENV } from './synth';

type Pair = { Name: string; Value?: string; ValueFrom?: unknown };

describe('SiteStack', () => {
  const template = templateOf(synthStacks().site);
  const [taskDefinition] = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
  const [container] = taskDefinition.Properties.ContainerDefinitions;
  const environment = Object.fromEntries((container.Environment as Pair[]).map((pair) => [pair.Name, pair.Value]));

  it('creates a cluster named after the project', () => {
    template.hasResourceProperties('AWS::ECS::Cluster', { ClusterName: 'onpremsite' });
  });

  it('creates no network or load balancer', () => {
    template.resourceCountIs('AWS::EC2::VPC', 0);
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::LoadBalancer', 0);
  });

  it('gives the machine a role Systems Manager can hand out', () => {
    template.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'OnPremSite-InstanceRole',
      AssumeRolePolicyDocument: {
        Statement: [Match.objectLike({ Principal: { Service: 'ssm.amazonaws.com' }, Action: 'sts:AssumeRole' })],
      },
    });
    const role = Object.values(template.findResources('AWS::IAM::Role'))
      .find((candidate) => candidate.Properties.RoleName === 'OnPremSite-InstanceRole');
    const managed = JSON.stringify(role?.Properties.ManagedPolicyArns);
    expect(managed).toContain('AmazonSSMManagedInstanceCore');
    expect(managed).toContain('AmazonEC2ContainerServiceforEC2Role');
  });

  it('lets the machine pull the image, write backups and logs, and read its secrets', () => {
    const actions = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement)
      .flatMap((statement) => statement.Action);
    expect(actions).toEqual(expect.arrayContaining([
      'ecr:BatchGetImage',
      's3:PutObject',
      'logs:PutLogEvents',
      'secretsmanager:GetSecretValue',
    ]));
  });

  it('defines the app as an external task on the machine network', () => {
    expect(taskDefinition.Properties).toMatchObject({
      Family: 'onpremsite-app',
      NetworkMode: 'host',
      RequiresCompatibilities: ['EXTERNAL'],
      Volumes: [{ Name: 'work', Host: { SourcePath: '/var/lib/onpremsite/work' } }],
    });
    expect(container.MountPoints).toEqual([{ SourceVolume: 'work', ContainerPath: '/work', ReadOnly: false }]);
  });

  it('points the app at services on the machine and at the cloud', () => {
    expect(environment).toMatchObject({
      PORT: '3000',
      POSTGRES_HOST: '127.0.0.1',
      NATS_URL: 'nats://127.0.0.1:4222',
      MACHINE_MQTT_URL: 'mqtt://127.0.0.1:1883',
      MACHINE_MQTT_PROTOCOL: '4',
      MACHINE_MQTT_USERNAME: '{clientId}',
      CLOUD_URL: TEST_CLOUD_URL,
      WORK_DIR: '/work',
      NODE_ID: 'node-1',
    });
    // The executor id is the site and node, so each node of a site recovers only its own runs.
    expect(environment).not.toHaveProperty('DBOS__VMID');
  });

  it('injects every credential as a secret', () => {
    const names = (container.Secrets as Pair[]).map((pair) => pair.Name).sort();
    expect(names).toEqual(['CLOUD_API_KEY', 'CLOUD_BOT_ID', 'JWT_SECRET', 'LT_ADMIN_PASSWORD', 'MACHINE_MQTT_PASSWORD', 'NATS_TOKEN', 'POSTGRES_PASSWORD']);
    for (const name of names) expect(environment).not.toHaveProperty(name);
  });

  it('reads the cloud key and bot id from fields of one secret', () => {
    const secrets = Object.fromEntries((container.Secrets as Pair[]).map((pair) => [pair.Name, JSON.stringify(pair.ValueFrom)]));
    expect(secrets.CLOUD_API_KEY).toContain(':apiKey::');
    expect(secrets.CLOUD_BOT_ID).toContain(':botId::');
  });

  it('sends logs to the app log group without blocking and restarts the app in place', () => {
    expect(container.LogConfiguration).toMatchObject({
      LogDriver: 'awslogs',
      Options: { 'awslogs-stream-prefix': 'app', mode: 'non-blocking', 'max-buffer-size': '26214400b' },
    });
    expect(JSON.stringify(container.LogConfiguration.Options['awslogs-group'])).toContain('appLogGroup');
    expect(container.RestartPolicy).toMatchObject({ Enabled: true });
  });

  it('runs the app as one external service that replaces its task on deploy', () => {
    template.hasResourceProperties('AWS::ECS::Service', {
      ServiceName: 'app',
      LaunchType: 'EXTERNAL',
      DesiredCount: 0,
      DeploymentConfiguration: {
        MinimumHealthyPercent: 0,
        MaximumPercent: 100,
        DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      },
    });
  });

  it('takes the desired count, image tag and asset address as context', () => {
    const { site } = defineStacks(
      createApp({ desiredCount: 1, imageTag: 'v1.2.3', assetBaseUrl: 'http://192.168.1.50:3001' }),
      TEST_ENV,
    );
    const overridden = templateOf(site);
    overridden.hasResourceProperties('AWS::ECS::Service', { DesiredCount: 1 });
    const [definition] = Object.values(overridden.findResources('AWS::ECS::TaskDefinition'));
    const [app] = definition.Properties.ContainerDefinitions;
    expect(JSON.stringify(app.Image)).toContain(':v1.2.3');
    expect(app.Environment).toContainEqual({ Name: 'ASSET_BASE_URL', Value: 'http://192.168.1.50:3001' });
  });

  it('turns on MCP sign-in when an issuer is set', () => {
    const { site } = defineStacks(createApp({ oauthIssuer: 'http://192.168.1.50:3000' }), TEST_ENV);
    const [definition] = Object.values(templateOf(site).findResources('AWS::ECS::TaskDefinition'));
    const [app] = definition.Properties.ContainerDefinitions;
    expect(app.Environment).toContainEqual({ Name: 'LT_OAUTH_ISSUER', Value: 'http://192.168.1.50:3000' });
    expect(environment).not.toHaveProperty('LT_OAUTH_ISSUER');
  });

  it('runs the app alone unless the mock floor is asked for', () => {
    const { site } = defineStacks(createApp({ mockFloor: false }), TEST_ENV);
    const [definition] = Object.values(templateOf(site).findResources('AWS::ECS::TaskDefinition'));
    const containers = definition.Properties.ContainerDefinitions;
    expect(containers).toHaveLength(1);
    const names = (containers[0].Environment as Pair[]).map((pair) => pair.Name);
    expect(names).not.toContain('SITE_FLOOR');
    expect(environment).toMatchObject({ SITE_ID: 'site-1' });
  });

  it('runs the mock floor beside the app from the same image and provisions its machines', () => {
    const { site } = defineStacks(createApp({ mockFloor: true, imageTag: 'v1.2.3' }), TEST_ENV);
    const [definition] = Object.values(templateOf(site).findResources('AWS::ECS::TaskDefinition'));
    const [app, mock] = definition.Properties.ContainerDefinitions;
    expect(app.Environment).toContainEqual({ Name: 'SITE_FLOOR', Value: 'tutorial' });
    expect(app.Environment).toContainEqual({ Name: 'MACHINE_RECEIPT_DELAY_MS', Value: '0' });
    expect(app.Environment).toContainEqual({ Name: 'LT_BROKER_STATUS_GAP_MS', Value: '60000' });
    // The app's connector logs in to each mock printer's own broker over TLS, on its port.
    expect(app.Environment.map((e: { Name: string }) => e.Name)).not.toContain('BAMBU_MQTT_TLS');
    expect(app.Environment).toContainEqual({ Name: 'BAMBU_MQTT_PORTS', Value: '*:8800+' });
    expect(app.Environment).toContainEqual({ Name: 'PRINTERS_PER_LINE', Value: '4' });
    expect(mock).toMatchObject({
      Name: 'mock-floor',
      Essential: false,
      Command: ['node', 'build/mock/main.js'],
      RestartPolicy: { Enabled: true },
    });
    expect(mock.Image).toEqual(app.Image);
    expect(mock.LogConfiguration).toMatchObject({
      LogDriver: 'awslogs',
      Options: { 'awslogs-stream-prefix': 'mock-floor', mode: 'non-blocking' },
    });
    expect(mock.Environment).toEqual(expect.arrayContaining([
      { Name: 'SITE_ID', Value: 'site-1' },
      { Name: 'MACHINE_MQTT_URL', Value: 'mqtt://127.0.0.1:1883' },
      { Name: 'MACHINE_MQTT_PROTOCOL', Value: '4' },
      { Name: 'MACHINE_MQTT_USERNAME', Value: '{clientId}' },
      { Name: 'SHARE_HOSTS', Value: '*:127.0.0.1' },
      { Name: 'SHARE_USER', Value: 'line' },
      { Name: 'PRINT_SECONDS', Value: '120' },
      { Name: 'BAMBU_MQTT_PORTS', Value: '*:8800+' },
      { Name: 'PRINTERS_PER_LINE', Value: '4' },
    ]));
    expect(mock.Secrets.map((secret: { Name: string }) => secret.Name)).toEqual(['MACHINE_MQTT_PASSWORD']);
  });

  it('runs mock prints as long as the deploy says', () => {
    const { site } = defineStacks(createApp({ mockFloor: true, mockPrintSeconds: 30 }), TEST_ENV);
    const [definition] = Object.values(templateOf(site).findResources('AWS::ECS::TaskDefinition'));
    const [, mock] = definition.Properties.ContainerDefinitions;
    expect(mock.Environment).toContainEqual({ Name: 'PRINT_SECONDS', Value: '30' });
  });

  it('puts as many printers on each line as the deploy says, in both containers, with room for them', () => {
    const { site } = defineStacks(createApp({ mockFloor: true, mockPrintersPerLine: 50 }), TEST_ENV);
    const [definition] = Object.values(templateOf(site).findResources('AWS::ECS::TaskDefinition'));
    const [app, mock] = definition.Properties.ContainerDefinitions;
    expect(app.Environment).toContainEqual({ Name: 'PRINTERS_PER_LINE', Value: '50' });
    expect(mock.Environment).toContainEqual({ Name: 'PRINTERS_PER_LINE', Value: '50' });
    expect(mock.MemoryReservation).toBe(128 + 4 * 100);
  });
});
