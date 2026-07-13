FROM python:3.11-slim

# python:3.11-slim's dpkg config excludes /usr/share/doc/* to keep the image
# small (see /etc/dpkg/dpkg.cfg.d/docker) -- but tilemaker's OpenMapTiles
# config.json/process.lua ship there (Debian packaging choice, not upstream's),
# so without this override they'd silently fail to install and tilemaker would
# only fail at runtime, not at build time.
RUN echo "path-include /usr/share/doc/tilemaker/*" > /etc/dpkg/dpkg.cfg.d/tilemaker-docs

RUN apt-get update && apt-get install -y --no-install-recommends \
    osmium-tool \
    tilemaker \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Tilemaker's stock config-openmaptiles.json references 4 layers (ocean,
# urban_areas, ice_shelf, glacier) sourced from external Natural Earth
# shapefiles we don't bundle -- tilemaker errors on those without a --bbox
# and the shapefiles present. We strip just those 4 layer entries rather than
# hand-maintaining a full copy of the config: process-openmaptiles.lua (which
# this config must stay paired with) references sub-layers that differ across
# tilemaker versions, so editing the version actually installed by apt keeps
# them in sync automatically instead of drifting from a hand-copied version.
RUN python3 -c "\
import json; \
p = '/usr/share/doc/tilemaker/examples/config-openmaptiles.json'; \
config = json.load(open(p)); \
[config['layers'].pop(k, None) for k in ('ocean', 'urban_areas', 'ice_shelf', 'glacier')]; \
json.dump(config, open('tilemaker-config.json', 'w'))"

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY scripts ./scripts

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
    CMD curl -f http://localhost:8000/api/health || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
