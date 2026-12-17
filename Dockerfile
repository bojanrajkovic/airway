# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM node:26.15.0-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS build
# Node dropped corepack in version 25, so npm installs pnpm. Renovate keeps PNPM_VERSION in step with mise.toml.
# renovate: datasource=npm depName=pnpm
ARG PNPM_VERSION=12.29.0
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /app
# pnpm fetch reads only the lockfile, so Docker reuses this layer when only the source changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile && pnpm build
# Copies only the server and its production dependencies to /out.
RUN pnpm --filter @airway/server deploy --prod --offline /out

# The container runs as UID 65532.
# The image name includes the Node major version.
# When that version changes, scripts/renovate/distroless-node.sh updates the image name.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9
# NODE_OPTIONS makes every node process in the container load the telemetry preload, so a command
# run by hand, such as `node dist/main.js rebuild`, sends telemetry too.
ENV NODE_ENV=production PORT=3000 NODE_OPTIONS=--import=/app/dist/instrument.js
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
# These arguments come last, so a new commit rebuilds only this layer.
ARG VERSION=dev GIT_SHA=dev
ENV AIRWAY_VERSION=$VERSION AIRWAY_GIT_SHA=$GIT_SHA
EXPOSE 3000
CMD ["dist/main.js"]
