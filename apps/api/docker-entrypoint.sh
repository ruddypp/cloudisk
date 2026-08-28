#!/bin/sh
#
# Start the API, optionally migrating first.
#
# Two deployment shapes need different answers to "who runs the migration".
# Compose runs it as a separate one-shot service, so the API must not; Railway
# deploys a single service and has nowhere else to put it, so the API must.
# The variable makes that a deployment decision rather than a code change, and
# the default is off — a process that migrates a database nobody asked it to is
# a worse surprise than one that refuses to start.
#
# `exec` matters: it replaces this shell with node, so SIGTERM reaches the
# process that installed a handler for it. Without it the shell would take the
# signal and in-flight requests would be cut off mid-response.
set -e

if [ "${RUN_MIGRATIONS_ON_START:-false}" = "true" ]; then
  echo "Applying database migrations..."
  ./node_modules/.bin/prisma migrate deploy
fi

exec node dist/server.js
