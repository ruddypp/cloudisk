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

# ---- migrations -----------------------------------------------------------
# A separate image, run once per release rather than by every replica.
#
# Running `migrate deploy` on application start looks convenient and is wrong at
# more than one instance: replicas race to apply the same migration. Splitting
# it also keeps the Prisma CLI and its toolchain — roughly 145 MB — out of the
# image that actually serves traffic.
FROM build AS migrate
WORKDIR /app/apps/api
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

# ---- runtime --------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production

COPY --from=build --chown=node:node /out /app

# Never run as root.
USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# The process installs its own SIGTERM handler to drain in-flight requests, so
# it must receive the signal directly rather than through a shell.
CMD ["node", "dist/server.js"]
