FROM node:24.21.0-bookworm-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    TYPOGRAPHY_PYTHON=/opt/typography/bin/python \
    OMP_THREAD_LIMIT=1 \
    TYPOGRAPHY_TESSDATA_DIR=/opt/chromo-tessdata

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3-venv tesseract-ocr \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY typography/requirements.txt ./typography/requirements.txt
RUN python3 -m venv /opt/typography \
    && /opt/typography/bin/pip install --no-cache-dir --only-binary=:all: -r typography/requirements.txt
COPY typography/*.py typography/google-fonts.json typography/cldr-subsets.json typography/cldr-license.txt typography/ocr-models.json ./typography/
RUN /opt/typography/bin/python typography/ocr_models.py /opt/chromo-tessdata \
    && chmod -R a+rX /opt/chromo-tessdata
COPY scripts/typography.ts scripts/typography-worker-http.ts ./scripts/
COPY server/env.ts server/read-json.ts server/open-album-image.ts server/retry-after.ts server/typography-musicbrainz.ts server/typography-knowledge-providers.ts server/typography-source-font.ts ./server/
COPY server/db/schema.ts server/db/typography.ts server/db/typography-job.ts server/db/typography-provider-state.ts server/db/typography-source-check.ts ./server/db/
COPY shared ./shared/
COPY drizzle ./drizzle/
USER node
RUN --network=none probe=$(mktemp -d) \
    && PYTHONPATH=typography /opt/typography/bin/python -c 'from secondary_ocr import engine; engine()' \
    && node node_modules/tsx/dist/cli.mjs scripts/typography.ts "local:$probe" inspect apple 0 \
    && rm -rf -- "$probe"
ENTRYPOINT ["node", "node_modules/tsx/dist/cli.mjs", "scripts/typography.ts"]
