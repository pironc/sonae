#!/bin/sh
# Apply pending DB migrations, then hand off to the CMD (uvicorn in prod, or
# the --reload command from docker-compose.dev.yml). Keeping migrations here
# means every container start converges the schema to head before serving.
set -e

echo "[entrypoint] alembic upgrade head..."
alembic upgrade head

echo "[entrypoint] starting: $*"
exec "$@"
