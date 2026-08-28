# Multi-stage build for the web app.
#
# Next.js "standalone" output traces exactly which files the server needs and
# emits them with a minimal node_modules, so the runtime image carries neither
# the build toolchain nor the workspace's development dependencies.

FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

# ---- build ----------------------------------------------------------------
FROM base AS build

# Installed and built in one stage. A pnpm install produces a tree of symlinks
# into a virtual store, which does not survive being copied between stages.
COPY . .
RUN pnpm install --frozen-lockfile

# `NEXT_PUBLIC_*` values are inlined into the client bundle at build time, so
# the browser-facing API origin has to be known here, not at container start.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
# Asks Next for the standalone server this image is built around. Vercel builds
# the same source without it.
ENV BUILD_STANDALONE=true
RUN pnpm --filter @sfs/web build

# ---- runtime --------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# The standalone bundle is laid out from the workspace root, so the server sits
# at apps/web/server.js. Static assets and public files are not traced and are
# copied alongside it.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public

USER node
EXPOSE 3000

CMD ["node", "apps/web/server.js"]
