#!/usr/bin/env bash
# Deploys a built image to Cloud Run. GitHub Actions runs this on every push to
# `main` (dev) and every `v*` release tag (prod); see .github/workflows/deploy.yml.
# Run by hand: scripts/deploy.sh <dev|prod> <image> [extra gcloud run deploy flags]
set -euo pipefail

ENV=${1:?usage: deploy.sh <dev|prod> <image>}
IMAGE=${2:?usage: deploy.sh <dev|prod> <image>}
shift 2

case "$ENV" in
  dev)  PROJECT=algopedia-dev; MAX_INSTANCES=1 ;;
  prod) PROJECT=algopedia;     MAX_INSTANCES=3 ;;
  *) echo "unknown environment: $ENV" >&2; exit 1 ;;
esac

gcloud run deploy algopedia \
  --project="$PROJECT" \
  --region=us-east4 \
  --image="$IMAGE" \
  --service-account="algopedia-run@$PROJECT.iam.gserviceaccount.com" \
  --set-secrets=DATABASE_URL=database-url:latest,IP_HASH_KEY=ip-hash-key:latest \
  --update-env-vars=TRUSTED_PROXY_HOPS=1,DEPLOY_ENV="$ENV" \
  --allow-unauthenticated \
  --min-instances=0 \
  --max-instances="$MAX_INSTANCES" \
  --memory=512Mi \
  "$@"
