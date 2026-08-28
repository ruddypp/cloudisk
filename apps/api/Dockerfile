# Multi-stage build for the API.
#
# The runtime image contains no compiler, no test tooling, no source, and no
# development dependencies. The application itself is a single bundled file, so
# what ships is the Node runtime plus the few packages that must resolve at
# runtime — Prisma's client and its query engine.

FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

# ---- build ----------------------------------------------------------------
FROM base AS build

COPY . .
RUN pnpm install --frozen-lockfile

# Generate before bundling: tsup treats @prisma/client as external, so the
# generated client has to exist as a real package rather than be inlined.
RUN pnpm --filter @sfs/api exec prisma generate
RUN pnpm --filter @sfs/api build

# `pnpm deploy` flattens the workspace package and its production dependencies
# into one self-contained directory. Without it, a pnpm install leaves a tree of
# symlinks into a virtual store that cannot be copied between stages.
# The deployed tree is a fresh install, so the client is generated again inside
# it. Copying the one from the build tree instead leaves an ungenerated stub
# behind and the process dies at import — found by running the image.
RUN pnpm --filter @sfs/api --prod deploy --legacy /out \
 && cd /out \
 && ./node_modules/.bin/prisma generate \
 && rm -rf src tests *.config.ts tsconfig.json eslint.config.js Dockerfile

# ---- runtime --------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production

COPY --from=build --chown=node:node /out /app
COPY --from=build --chown=node:node /app/apps/api/docker-entrypoint.sh /app/docker-entrypoint.sh

# Never run as root.
USER node
EXPOSE 4000

# Reads PORT, because a platform that assigns one — Railway does — would
# otherwise have a container reporting unhealthy while serving fine.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# The entrypoint execs node, so the process still receives SIGTERM directly and
# drains in-flight requests with its own handler.
#
# Migrations run from this same image, either by the entrypoint when
# RUN_MIGRATIONS_ON_START=true or as a separate command:
#   ./node_modules/.bin/prisma migrate deploy
# A dedicated migration image built from the build stage carried the entire
# workspace — three gigabytes to run one command — and this image already has
# the CLI and the schema it needs.
CMD ["./docker-entrypoint.sh"]
