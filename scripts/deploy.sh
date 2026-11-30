#!/usr/bin/env bash
# Builds the working tree in Cloud Build and deploys it to Cloud Run.
# Run: npm run deploy (after npm run db:migrate:prod, if there are new migrations)
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=algopedia
gcloud run deploy algopedia \
  --project="$PROJECT" \
  --region=us-east4 \
  --source=. \
  --build-service-account="projects/$PROJECT/serviceAccounts/algopedia-build@$PROJECT.iam.gserviceaccount.com" \
  --service-account="algopedia-run@$PROJECT.iam.gserviceaccount.com" \
  --set-secrets=DATABASE_URL=database-url:latest,IP_HASH_KEY=ip-hash-key:latest \
  --update-env-vars=TRUSTED_PROXY_HOPS=1 \
  --allow-unauthenticated \
  --min-instances=0 \
  --max-instances=3 \
  --memory=512Mi \
  "$@"
