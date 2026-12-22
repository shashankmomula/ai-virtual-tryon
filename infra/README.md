# VTON on ECS

One Fargate task in the backend's `aeza` cluster, mirroring the EC2's compose
stack: `api` (8080), `worker`, `validator` (8000, built from the
user-validation repo's `Dockerfile.api`), plus the OpenTelemetry sidecars.
The shared `aeza-ops-alb` replaces Caddy: `vton.aeza.in/validate*` goes to the
validator, the rest of the host to the api.

## Cutover (one time)

Prerequisite: the backend's ECR pull-through cache rule is deployed
(Aeza-V1-backend#13).

1. **Secret** (`aeza/shared/vton`, a JSON object): the keys from the EC2's
   `.env` (`DATABASE_URL` direct, `VTON_SERVICE_SECRET`,
   `GOOGLE_CREDENTIALS_JSON`, `GCP_PROJECT_ID`, buckets, etc.) **plus**
   `YOLO_SERVICE_SECRET`. The api and worker read the whole secret
   (`APP_SECRETS`); the validator reads only `YOLO_SERVICE_SECRET`, `FIT_CHECK_MODE`,
   `GOOGLE_CREDENTIALS_JSON` and `GCP_PROJECT_ID`, which must be present.
2. **Registries:** `npx cdk deploy AezaVtonRepo`.
3. **Images** (x86_64), tagged with the commit SHA:
   ```bash
   aws ecr get-login-password --region ap-south-1 | docker login --username AWS --password-stdin 612962922356.dkr.ecr.ap-south-1.amazonaws.com
   docker build --platform linux/amd64 -t 612962922356.dkr.ecr.ap-south-1.amazonaws.com/aeza-vton:$(git rev-parse HEAD) .
   docker push 612962922356.dkr.ecr.ap-south-1.amazonaws.com/aeza-vton:$(git rev-parse HEAD)
   # from the user-validation repo:
   docker build --platform linux/amd64 -f Dockerfile.api -t 612962922356.dkr.ecr.ap-south-1.amazonaws.com/aeza-vton-validator:$(git rev-parse HEAD) .
   docker push 612962922356.dkr.ecr.ap-south-1.amazonaws.com/aeza-vton-validator:$(git rev-parse HEAD)
   ```
4. **Service:** `npx cdk deploy AezaVton -c imageTag=<vton sha> -c validatorTag=<validator sha> -c alarmEmail=<email>`.
   The deploy waits on the certificate: add the validation CNAME it shows
   (ACM console) in GoDaddy.
5. **Test before DNS moves** (the ALB serves the host already):
   `curl --resolve vton.aeza.in:443:<alb ip> https://vton.aeza.in/health` and
   `/validate/health` → expect the validator's `/health` is not public any more;
   check `/health` (api) and a JWT'd `/validate` from the backend's side.
6. **DNS:** in GoDaddy, replace the `vton` A record (13.127.31.162) with a CNAME
   to the ALB's DNS name. Watch X-Ray for `aeza-vton-api`, `-worker` and
   `-validator`.
7. **Rollback:** point `vton` back at 13.127.31.162. Keep the EC2 **stopped,
   not terminated**, for a few days.

Migrations still run by hand before a release that needs them (`npm run migrate`).

## Deploys after the first one (GitHub Actions)

A push to `main` builds the app image (`aeza-vton:<sha>`), points the `api` and `worker`
containers of the running task definition at it, rolls the service, waits for it to settle,
checks `https://vton.aeza.in/health` and rolls back if that fails
(`.github/workflows/deploy.yml`). The validator image is not built here; it stays at whatever
the service runs (built from the user-validation repo).

- Run by hand from Actions → Deploy: `sha` redeploys an existing image, `restart_only`
  restarts the tasks so they re-read `aeza/shared/vton`.
- Setup, once: `npx cdk deploy AezaVton -c imageTag=<running sha> -c validatorTag=<running sha> -c alarmEmail=<email>`
  (adds the `DeployRole`), then set the repo variable `AWS_DEPLOY_ROLE_ARN` to the stack's
  `DeployRoleArn` output. The workflow does nothing until that variable exists.
- Any later `cdk deploy AezaVton`: pass the tags the service runs now (the last deploy's run
  summary prints the image tag), or CDK registers a revision with the older image.
