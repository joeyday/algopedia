# Production image for Cloud Run. Secrets come from the environment at runtime, not the build.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
# DEPLOY_ENV defaults to prod, so dev-only pages stay hidden unless a deploy says otherwise.
ENV NODE_ENV=production HOST=0.0.0.0 DEPLOY_ENV=prod
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
# Cloud Run sets PORT; the Astro node adapter reads it.
CMD ["node", "dist/server/entry.mjs"]
