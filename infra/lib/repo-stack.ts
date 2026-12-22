import { RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import { Construct } from 'constructs';
import { config } from './config';

/** The two images: the VTON app (api + worker) and the pose validator (built from the user-validation repo). */
export class RepoStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, { ...props, description: 'Aeza VTON image registries' });
    for (const [key, repositoryName] of Object.entries(config.repos)) {
      new ecr.Repository(this, `Repo-${key}`, {
        repositoryName,
        imageTagMutability: ecr.TagMutability.IMMUTABLE,
        imageScanOnPush: true,
        removalPolicy: RemovalPolicy.RETAIN,
        lifecycleRules: [{ maxImageCount: config.imagesKept, description: 'Keep the last 30 images' }],
      });
    }
  }
}
