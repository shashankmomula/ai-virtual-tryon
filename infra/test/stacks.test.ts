import { test } from 'node:test'
import assert from 'node:assert/strict'
import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { RepoStack } from '../lib/repo-stack'
import { ServiceStack } from '../lib/service-stack'
import { config } from '../lib/config'

const env = { account: config.account, region: config.region }
const svc = () =>
  Template.fromStack(new ServiceStack(new App(), 'AezaVton', { env, imageTag: 'a'.repeat(40), validatorTag: 'v1', alarmEmail: 'ops@example.com' }))

test('repos: one immutable, scanned registry each for the app and the validator', () => {
  const t = Template.fromStack(new RepoStack(new App(), 'AezaVtonRepo', { env }))
  t.resourceCountIs('AWS::ECR::Repository', 2)
  t.hasResourceProperties('AWS::ECR::Repository', { RepositoryName: 'aeza-vton', ImageTagMutability: 'IMMUTABLE' })
  t.hasResourceProperties('AWS::ECR::Repository', { RepositoryName: 'aeza-vton-validator', ImageTagMutability: 'IMMUTABLE' })
})

test('one x86 task mirrors the EC2: api, worker and validator, with the tracing sidecars', () => {
  svc().hasResourceProperties('AWS::ECS::TaskDefinition', {
    Family: 'aeza-vton', Cpu: '1024', Memory: '3072',
    RuntimePlatform: { CpuArchitecture: 'X86_64', OperatingSystemFamily: 'LINUX' },
    ContainerDefinitions: Match.arrayWith([
      Match.objectLike({ Name: 'otel-init-node', Essential: false }),
      Match.objectLike({ Name: 'otel-init-python', Essential: false }),
      Match.objectLike({ Name: 'ecs-cwagent', Essential: false }),
      Match.objectLike({
        Name: 'api',
        Command: ['node', 'src/server.js'],
        PortMappings: [{ ContainerPort: 8080, Protocol: 'tcp' }],
        DependsOn: [{ ContainerName: 'otel-init-node', Condition: 'SUCCESS' }],
        Secrets: [{ Name: 'APP_SECRETS', ValueFrom: Match.not(Match.stringLikeRegexp(':[A-Z_]+::$')) }],
      }),
      Match.objectLike({ Name: 'worker', Command: ['node', 'worker/index.js'] }),
      Match.objectLike({
        Name: 'validator',
        PortMappings: [{ ContainerPort: 8000, Protocol: 'tcp' }],
        DependsOn: [{ ContainerName: 'otel-init-python', Condition: 'SUCCESS' }],
      }),
    ]),
  })
})

test('the validator gets four named keys of the secret only, never the whole of it', () => {
  const defs = svc().findResources('AWS::ECS::TaskDefinition')
  const containers = Object.values(defs)[0].Properties.ContainerDefinitions as { Name: string; Secrets?: { Name: string }[] }[]
  const validator = containers.find((c) => c.Name === 'validator')!
  assert.deepEqual(validator.Secrets!.map((s) => s.Name).sort(), ['FIT_CHECK_MODE', 'GCP_PROJECT_ID', 'GOOGLE_CREDENTIALS_JSON', 'YOLO_SERVICE_SECRET'])
})

test('the load balancer replaces Caddy: /validate to the validator first, the rest of the host to the api', () => {
  const t = svc()
  t.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
    Priority: 29,
    Conditions: Match.arrayWith([Match.objectLike({ Field: 'path-pattern' })]),
  })
  t.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
    Priority: 30,
    Conditions: [Match.objectLike({ Field: 'host-header', HostHeaderConfig: { Values: ['vton.aeza.in'] } })],
  })
  t.resourceCountIs('AWS::ElasticLoadBalancingV2::TargetGroup', 2)
})

test('sidecar images come through the ECR pull-through cache, not straight from public.ecr.aws', () => {
  const images = JSON.stringify(svc().findResources('AWS::ECS::TaskDefinition'))
  assert.equal(images.includes('public.ecr.aws/'), false)
  assert.equal(images.includes('/ecr-public/aws-observability/adot-autoinstrumentation-python'), true)
})
