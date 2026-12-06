# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM node:26.14.0-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS build
# Node dropped corepack in version 25, so npm installs pnpm. Renovate keeps PNPM_VERSION in step with mise.toml.
# renovate: datasource=npm depName=pnpm
ARG PNPM_VERSION=12.26.0
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /app
# pnpm fetch reads only the lockfile and the patches that pnpm-workspace.yaml lists, so Docker reuses
# this layer when only the source changes.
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
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:856db4bb580bcae43603aeba041fb63ed778add6d65a48a09dcdf6005a271b2c
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
# These arguments come last, so a new commit rebuilds only this layer.
ARG VERSION=dev GIT_SHA=dev
ENV AIRWAY_VERSION=$VERSION AIRWAY_GIT_SHA=$GIT_SHA
EXPOSE 3000
CMD ["--import", "./dist/instrument.js", "dist/main.js"]
