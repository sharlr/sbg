FROM node:22-bookworm-slim
# postgresql-client-16 (PGDG) so pg_dump / pg_restore match the PostgreSQL 16 server.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates curl \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && echo 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main' > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update && apt-get install -y --no-install-recommends postgresql-client-16 \
 && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core fonts-noto-color-emoji \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /backups && chown node:node /backups
# Chromium for server-side PDF rendering of print pages (puppeteer-core). Bundled download is skipped.
ENV CHROMIUM_PATH=/usr/bin/chromium PUPPETEER_SKIP_DOWNLOAD=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma ./prisma
RUN npm run generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm test
USER node
EXPOSE 4000
# Platform migrations run as sbg_migrator (directUrl); tenant migrations are run only by provisioning / CLI.
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy --schema prisma/platform/schema.prisma && node dist/main.js"]
