export const config = {
  account: '612962922356',
  region: 'ap-south-1',
  vpcId: 'vpc-09a97c221ad2fbbe2',
  azs: ['ap-south-1a', 'ap-south-1b', 'ap-south-1c'],
  publicSubnetIds: ['subnet-0535e97aa12382752', 'subnet-04fe518d954088f20', 'subnet-023846f94136c9fe1'],
  // All three subnets use the VPC's main route table.
  publicSubnetRouteTableId: 'rtb-05bc00ea3d1f33df9',
  httpsListenerArn: 'arn:aws:elasticloadbalancing:ap-south-1:612962922356:listener/app/aeza-ops-alb/55d49ffbb20578cc/0bce19e201a03785',
  albSecurityGroupId: 'sg-004e3179b829a34e4',
  // The same hostname the EC2 serves, so the cutover is a DNS change and no
  // caller's URL changes.
  hostname: 'vton.aeza.in',
  // /validate must win over the host's catch-all, as in the old Caddyfile:
  // a lower number is evaluated first. Free slots: 10 (backend) and 20 (FA) are taken.
  validatorRulePriority: 29,
  apiRulePriority: 30,
  name: 'aeza-vton',
  // Owned by the backend's AezaBackend stack; imported here.
  clusterName: 'aeza',
  // One secret for the api and worker (unpacked from APP_SECRETS by
  // src/config/app-secrets.js). The validator reads only four named keys of
  // it, so it never sees DATABASE_URL or the VTON secret.
  secretName: 'aeza/shared/vton',
  repos: { app: 'aeza-vton', validator: 'aeza-vton-validator' },
  imagesKept: 30,
  // GitHub Actions deploys (.github/workflows/deploy.yml). The OIDC provider already exists in
  // the account (the backend's stack made it); only this repo's main branch may assume the role.
  githubOidcArn: 'arn:aws:iam::612962922356:oidc-provider/token.actions.githubusercontent.com',
  // GitHub sends the immutable form (org and repo ids), as for the backend's role.
  githubSub: 'repo:Eclypse-Console@215456552/vton-microservice@1357228572:ref:refs/heads/main',
} as const;
