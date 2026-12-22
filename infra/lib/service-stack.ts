import { CfnOutput, Duration, Stack, StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import { Construct } from 'constructs';
import { config } from './config';

export interface ServiceStackProps extends StackProps {
  /** The VTON app image (api + worker). */
  imageTag: string;
  /** The pose validator image (user-validation repo, Dockerfile.api). */
  validatorTag: string;
  alarmEmail: string;
}

/**
 * The VTON EC2 box, moved to ECS Fargate as ONE task, mirroring its compose
 * stack: `api` (8080), `worker` (the job queue) and `validator` (8000), plus
 * the tracing sidecars the backend and the Fashion Assistant use. One task, not
 * three services, so it costs about what the t3.small did; split it later if
 * the worker or the validator needs to scale on its own.
 *
 * The load balancer replaces Caddy: vton.aeza.in/validate* goes to the
 * validator, everything else to the api. Same hostname, so the cutover is a
 * DNS change and no caller changes its URL.
 *
 * x86_64, like the EC2: the validator's ONNX/OpenCV wheels are untested on ARM.
 */
export class ServiceStack extends Stack {
  constructor(scope: Construct, id: string, props: ServiceStackProps) {
    super(scope, id, { ...props, description: 'Aeza VTON (api, worker, validator) on ECS Fargate' });

    const vpc = ec2.Vpc.fromVpcAttributes(this, 'Vpc', {
      vpcId: config.vpcId, availabilityZones: [...config.azs], publicSubnetIds: [...config.publicSubnetIds],
      publicSubnetRouteTableIds: config.publicSubnetIds.map(() => config.publicSubnetRouteTableId),
    });
    const albSg = ec2.SecurityGroup.fromSecurityGroupId(this, 'AlbSg', config.albSecurityGroupId, { mutable: false });
    const listener = elbv2.ApplicationListener.fromApplicationListenerAttributes(this, 'Https', {
      listenerArn: config.httpsListenerArn, securityGroup: albSg,
    });
    const appRepo = ecr.Repository.fromRepositoryName(this, 'AppRepo', config.repos.app);
    const validatorRepo = ecr.Repository.fromRepositoryName(this, 'ValidatorRepo', config.repos.validator);
    const secret = secretsmanager.Secret.fromSecretNameV2(this, 'Settings', config.secretName);
    // The cluster belongs to the backend's AezaBackend stack.
    const cluster = ecs.Cluster.fromClusterAttributes(this, 'Cluster', {
      clusterName: config.clusterName, vpc, securityGroups: [],
    });
    const logGroup = new logs.LogGroup(this, 'Logs', {
      logGroupName: `/ecs/${config.name}`, retention: logs.RetentionDays.ONE_MONTH,
    });

    const task = new ecs.FargateTaskDefinition(this, 'Task', {
      family: config.name, cpu: 1024, memoryLimitMiB: 3072,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });

    // ── Tracing: images through our ECR's pull-through cache (rule declared in
    //    the backend's stack), so a public.ecr.aws outage cannot stop a task.
    const mirrored = (path: string) =>
      ecs.ContainerImage.fromRegistry(`${this.account}.dkr.ecr.${this.region}.amazonaws.com/ecr-public/${path}`);
    const executionRole = task.obtainExecutionRole();
    executionRole.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ['ecr:BatchGetImage', 'ecr:GetDownloadUrlForLayer', 'ecr:BatchImportUpstreamImage', 'ecr:CreateRepository'],
      resources: [`arn:aws:ecr:${this.region}:${this.account}:repository/ecr-public/*`],
    }));
    executionRole.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ['ecr:GetAuthorizationToken'], resources: ['*'] }));

    task.addVolume({ name: 'otel-node' });
    task.addVolume({ name: 'otel-python' });
    const initNode = task.addContainer('OtelInitNode', {
      containerName: 'otel-init-node',
      image: mirrored('aws-observability/adot-autoinstrumentation-node:v0.13.0'),
      essential: false,
      command: ['cp', '-a', '/autoinstrumentation/.', '/otel-auto-instrumentation-node'],
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'otel-init', logGroup }),
    });
    initNode.addMountPoints({ sourceVolume: 'otel-node', containerPath: '/otel-auto-instrumentation-node', readOnly: false });
    const initPython = task.addContainer('OtelInitPython', {
      containerName: 'otel-init-python',
      image: mirrored('aws-observability/adot-autoinstrumentation-python:v0.20.0'),
      essential: false,
      command: ['cp', '-a', '/autoinstrumentation/.', '/otel-auto-instrumentation-python'],
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'otel-init', logGroup }),
    });
    initPython.addMountPoints({ sourceVolume: 'otel-python', containerPath: '/otel-auto-instrumentation-python', readOnly: false });

    task.addContainer('CwAgent', {
      containerName: 'ecs-cwagent',
      image: mirrored('cloudwatch-agent/cloudwatch-agent:1.300073.0b1828'),
      essential: false,
      memoryReservationMiB: 64,
      environment: {
        CW_CONFIG_CONTENT: JSON.stringify({
          // Traces only, to X-Ray: OTLP in, plus the sampling proxy on :2000. No Application
          // Signals (per-request metrics nobody read, ~$100/month with Container Insights).
          traces: { traces_collected: { xray: {}, otlp: {} } },
        }),
      },
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'cwagent', logGroup }),
    });
    task.addToTaskRolePolicy(new iam.PolicyStatement({
      actions: ['xray:PutTraceSegments', 'xray:PutTelemetryRecords', 'xray:GetSamplingRules',
        'xray:GetSamplingTargets', 'xray:GetSamplingStatisticSummaries'],
      resources: ['*'],
    }));
    task.addToTaskRolePolicy(new iam.PolicyStatement({
      actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents', 'logs:DescribeLogStreams', 'logs:PutRetentionPolicy'],
      // service-events: deployment/incident markers the newer ADOT agents send per service.
      resources: [
        `arn:aws:logs:${this.region}:${this.account}:log-group:/aws/service-events/aeza-vton-*`,
      ],
    }));

    /** The OpenTelemetry settings every traced container shares; `service` names its node in the X-Ray map. */
    const tracing = (service: string) => ({
      OTEL_RESOURCE_ATTRIBUTES: `service.name=${service},deployment.environment=shared,aws.log.group.names=/ecs/${config.name}`,
      OTEL_AWS_APPLICATION_SIGNALS_ENABLED: 'false',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://localhost:4318/v1/traces',
      OTEL_METRICS_EXPORTER: 'none',
      OTEL_LOGS_EXPORTER: 'none',
      OTEL_TRACES_SAMPLER: 'xray',
      OTEL_TRACES_SAMPLER_ARG: 'endpoint=http://localhost:2000',
      OTEL_PROPAGATORS: 'tracecontext,xray',
    });
    const nodeTracing = (service: string) => ({
      ...tracing(service),
      NODE_OPTIONS: '--require /otel-auto-instrumentation-node/autoinstrumentation.js',
    });

    // ── api: what the backend calls for a try-on (JWT, VTON_SERVICE_SECRET).
    const api = task.addContainer('Api', {
      containerName: 'api',
      image: ecs.ContainerImage.fromEcrRepository(appRepo, props.imageTag),
      command: ['node', 'src/server.js'],
      portMappings: [{ containerPort: 8080 }],
      environment: { NODE_ENV: 'production', PORT: '8080', RUN_WORKER: 'false', ...nodeTracing('aeza-vton-api') },
      // The whole secret as one variable, unpacked by src/config/app-secrets.js.
      secrets: { APP_SECRETS: ecs.Secret.fromSecretsManager(secret) },
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'api', logGroup }),
      stopTimeout: Duration.seconds(30),
      healthCheck: {
        command: ['CMD-SHELL', "NODE_OPTIONS= node -e \"fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\""],
        interval: Duration.seconds(30), timeout: Duration.seconds(5), retries: 3, startPeriod: Duration.seconds(30),
      },
    });

    // ── worker: runs the queued try-ons on OpenRouter. No port.
    const worker = task.addContainer('Worker', {
      containerName: 'worker',
      image: ecs.ContainerImage.fromEcrRepository(appRepo, props.imageTag),
      command: ['node', 'worker/index.js'],
      environment: { NODE_ENV: 'production', ...nodeTracing('aeza-vton-worker') },
      secrets: { APP_SECRETS: ecs.Secret.fromSecretsManager(secret) },
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'worker', logGroup }),
      // A job in flight gets time to finish before the task stops.
      stopTimeout: Duration.seconds(120),
    });

    // ── validator: the pose check (YOLO, ONNX), its own JWT audience. It is
    //    given four named keys of the secret only, as on the EC2.
    const validator = task.addContainer('Validator', {
      containerName: 'validator',
      image: ecs.ContainerImage.fromEcrRepository(validatorRepo, props.validatorTag),
      portMappings: [{ containerPort: 8000 }],
      environment: {
        YOLO_JWT_ISSUER: 'aeza-main-app',
        YOLO_JWT_AUDIENCE: 'yolo-validation',
        PYTHONPATH: '/otel-auto-instrumentation-python/opentelemetry/instrumentation/auto_instrumentation:/srv:/otel-auto-instrumentation-python',
        OTEL_PYTHON_DISTRO: 'aws_distro',
        OTEL_PYTHON_CONFIGURATOR: 'aws_configurator',
        ...tracing('aeza-vton-validator'),
      },
      secrets: {
        YOLO_SERVICE_SECRET: ecs.Secret.fromSecretsManager(secret, 'YOLO_SERVICE_SECRET'),
        GOOGLE_CREDENTIALS_JSON: ecs.Secret.fromSecretsManager(secret, 'GOOGLE_CREDENTIALS_JSON'),
        GCP_PROJECT_ID: ecs.Secret.fromSecretsManager(secret, 'GCP_PROJECT_ID'),
        // The EC2's .env sets it; read from the secret so the mode carries over unchanged.
        FIT_CHECK_MODE: ecs.Secret.fromSecretsManager(secret, 'FIT_CHECK_MODE'),
      },
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'validator', logGroup }),
      healthCheck: {
        // PYTHONPATH cleared: the probe must not load the tracing layer every 30 s.
        command: ['CMD-SHELL', "PYTHONPATH= python -c \"import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3).read()\""],
        // The ONNX model loads at start.
        interval: Duration.seconds(30), timeout: Duration.seconds(5), retries: 3, startPeriod: Duration.seconds(60),
      },
    });

    for (const [container, mount, init] of [
      [api, { sourceVolume: 'otel-node', containerPath: '/otel-auto-instrumentation-node', readOnly: true }, initNode],
      [worker, { sourceVolume: 'otel-node', containerPath: '/otel-auto-instrumentation-node', readOnly: true }, initNode],
      [validator, { sourceVolume: 'otel-python', containerPath: '/otel-auto-instrumentation-python', readOnly: true }, initPython],
    ] as const) {
      container.addMountPoints(mount);
      container.addContainerDependencies({ container: init, condition: ecs.ContainerDependencyCondition.SUCCESS });
    }

    const serviceSg = new ec2.SecurityGroup(this, 'ServiceSg', {
      vpc, description: 'Aeza VTON tasks, reachable from aeza-ops-alb only', allowAllOutbound: true,
    });
    serviceSg.addIngressRule(albSg, ec2.Port.tcp(8080), 'api from aeza-ops-alb');
    serviceSg.addIngressRule(albSg, ec2.Port.tcp(8000), 'validator from aeza-ops-alb');

    const service = new ecs.FargateService(this, 'Service', {
      serviceName: config.name, cluster, taskDefinition: task, desiredCount: 1,
      assignPublicIp: true, vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC }, securityGroups: [serviceSg],
      circuitBreaker: { rollback: true }, minHealthyPercent: 100, maxHealthyPercent: 200,
      healthCheckGracePeriod: Duration.seconds(120),
    });

    const apiTg = new elbv2.ApplicationTargetGroup(this, 'ApiTg', {
      vpc, port: 8080, protocol: elbv2.ApplicationProtocol.HTTP, targetType: elbv2.TargetType.IP,
      deregistrationDelay: Duration.seconds(30),
      healthCheck: { path: '/health', interval: Duration.seconds(15), timeout: Duration.seconds(5), healthyThresholdCount: 2 },
    });
    const validatorTg = new elbv2.ApplicationTargetGroup(this, 'ValidatorTg', {
      vpc, port: 8000, protocol: elbv2.ApplicationProtocol.HTTP, targetType: elbv2.TargetType.IP,
      deregistrationDelay: Duration.seconds(30),
      healthCheck: { path: '/health', interval: Duration.seconds(15), timeout: Duration.seconds(5), healthyThresholdCount: 2 },
    });
    service.loadBalancerTarget({ containerName: 'api', containerPort: 8080 }).attachToApplicationTargetGroup(apiTg);
    service.loadBalancerTarget({ containerName: 'validator', containerPort: 8000 }).attachToApplicationTargetGroup(validatorTg);

    // DNS validation: the deploy waits until the CNAME it outputs is in GoDaddy.
    const cert = new acm.Certificate(this, 'Cert', {
      domainName: config.hostname, validation: acm.CertificateValidation.fromDns(),
    });
    new elbv2.ApplicationListenerCertificate(this, 'ListenerCert', {
      listener, certificates: [elbv2.ListenerCertificate.fromArn(cert.certificateArn)],
    });
    new elbv2.ApplicationListenerRule(this, 'ValidatorRule', {
      listener, priority: config.validatorRulePriority,
      conditions: [elbv2.ListenerCondition.hostHeaders([config.hostname]), elbv2.ListenerCondition.pathPatterns(['/validate', '/validate/*'])],
      targetGroups: [validatorTg],
    });
    new elbv2.ApplicationListenerRule(this, 'ApiRule', {
      listener, priority: config.apiRulePriority,
      conditions: [elbv2.ListenerCondition.hostHeaders([config.hostname])],
      targetGroups: [apiTg],
    });

    const topic = new sns.Topic(this, 'Alarms', { displayName: 'Aeza VTON alarms' });
    topic.addSubscription(new subs.EmailSubscription(props.alarmEmail));
    const alarm = (id: string, metric: cloudwatch.IMetric, threshold: number, periods: number) =>
      new cloudwatch.Alarm(this, id, {
        metric, threshold, evaluationPeriods: periods,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new cwActions.SnsAction(topic));
    alarm('ApiErrors5xx', apiTg.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, { period: Duration.minutes(5), statistic: 'Sum' }), 20, 1);
    alarm('ApiUnhealthy', apiTg.metrics.unhealthyHostCount({ period: Duration.minutes(1), statistic: 'Maximum' }), 0, 2);
    alarm('ValidatorUnhealthy', validatorTg.metrics.unhealthyHostCount({ period: Duration.minutes(1), statistic: 'Maximum' }), 0, 2);

    // GitHub Actions on main builds the app image and rolls it out (.github/workflows/deploy.yml).
    // The validator image is built from the user-validation repo, so this role cannot push it.
    const oidc = iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(this, 'GithubOidc', config.githubOidcArn);
    const deployRole = new iam.Role(this, 'DeployRole', {
      description: 'GitHub Actions deploys of vton-microservice main',
      assumedBy: new iam.WebIdentityPrincipal(oidc.openIdConnectProviderArn, {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          'token.actions.githubusercontent.com:sub': config.githubSub,
        },
      }),
      maxSessionDuration: Duration.hours(1),
    });
    appRepo.grantPullPush(deployRole);
    appRepo.grant(deployRole, 'ecr:DescribeImages');
    // Registering is limited to this family. Describing cannot be limited, so the workflow
    // renders from the revision the service runs, never the family's latest.
    deployRole.addToPolicy(new iam.PolicyStatement({ actions: ['ecs:DescribeTaskDefinition'], resources: ['*'] }));
    deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['ecs:RegisterTaskDefinition'],
      resources: [`arn:aws:ecs:${this.region}:${this.account}:task-definition/${config.name}:*`],
    }));
    deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['ecs:UpdateService', 'ecs:DescribeServices'], resources: [service.serviceArn],
    }));
    deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['iam:PassRole'],
      resources: [task.taskRole.roleArn, task.obtainExecutionRole().roleArn],
      conditions: { StringEquals: { 'iam:PassedToService': 'ecs-tasks.amazonaws.com' } },
    }));

    new CfnOutput(this, 'DeployRoleArn', { value: deployRole.roleArn });
    new CfnOutput(this, 'ServiceName', { value: service.serviceName });
    new CfnOutput(this, 'CertificateArn', { value: cert.certificateArn });
  }
}
