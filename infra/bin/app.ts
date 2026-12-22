import { App } from 'aws-cdk-lib';
import { RepoStack } from '../lib/repo-stack';
import { ServiceStack } from '../lib/service-stack';
import { config } from '../lib/config';

const app = new App();
const env = { account: config.account, region: config.region };
new RepoStack(app, 'AezaVtonRepo', { env });

const imageTag = app.node.tryGetContext('imageTag');
const validatorTag = app.node.tryGetContext('validatorTag');
const alarmEmail = app.node.tryGetContext('alarmEmail');
if (imageTag && validatorTag && alarmEmail) {
  new ServiceStack(app, 'AezaVton', { env, imageTag, validatorTag, alarmEmail });
}
