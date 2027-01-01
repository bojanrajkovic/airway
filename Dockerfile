# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
# Node dropped corepack in version 25, so npm installs pnpm. Renovate keeps PNPM_VERSION in step with mise.toml.
# renovate: datasource=npm depName=pnpm
ARG PNPM_VERSION=12.31.0
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /app
# pnpm fetch reads only the lockfile, the workspace file, and the patches, so Docker reuses this layer
# when only the source changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile && pnpm build
# Copies only the server and its production dependencies to /out.
RUN pnpm --filter @airway/server deploy --prod --offline /out

# The container runs as UID 65532.
# The image name includes the Node major version.
# When that version changes, scripts/renovate/distroless-node.sh updates the image name.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661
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
