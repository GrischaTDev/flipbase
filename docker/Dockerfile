# ──────────────────────────────────────────────
# Stage 1 – Build
# ──────────────────────────────────────────────
FROM node:24.22.3-alpine3.24 AS build

WORKDIR /app

# Dependencies zuerst kopieren → Docker-Layer-Caching nutzen
COPY package.json package-lock.json ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")" --ignore-scripts --no-audit --no-fund \
    && npm ci --ignore-scripts

# Quellcode kopieren & produktions-Build erstellen
COPY . .

# SQL und Integritätsliste entstehen zusammen aus demselben Dateistand.
# Keine zweite, von Hand gepflegte Freigabeliste pro Migration.
RUN node scripts/package-migrations.mjs supabase/migrations /app/release-migrations

# Der Commit kommt von aussen herein: `.git` steht in .dockerignore, und das
# soll es auch, damit das Abbild keine Historie mitschleppt. Ohne diese
# Angaben traegt die Versionsanzeige einen Platzhalter - der Build laeuft
# trotzdem durch.
ARG FLIPBASE_COMMIT=""
ARG FLIPBASE_COMMIT_DATE=""
ARG FLIPBASE_VERSION=""
ENV FLIPBASE_COMMIT=$FLIPBASE_COMMIT
ENV FLIPBASE_COMMIT_DATE=$FLIPBASE_COMMIT_DATE
ENV FLIPBASE_VERSION=$FLIPBASE_VERSION

RUN node scripts/package-push-functions.mjs /app/release-push-functions "$FLIPBASE_COMMIT"
# Alle Edge Functions des Supabase-Funktionsdienstes reisen mit demselben Release.
# deploy.sh spiegelt sie nach den Migrationen und prüft jede Datei per SHA-256.
RUN node scripts/package-edge-functions.mjs /app/release-edge-functions "$FLIPBASE_COMMIT"

# `npm run build` statt `npx ng build`: Nur so laeuft der prebuild-Haken mit,
# der src/app/core/version.ts erzeugt. Diese Datei steht in .gitignore und
# liegt im Abbild deshalb nicht vor - mit `npx` brach der Build genau daran
# ab, waehrend er auf jedem Rechner mit vorhandener Datei durchlief.
RUN npm run build -- --configuration production

# Die öffentlich prüfbare Metadatendatei enthält ausschließlich die Git-SHA
# dieses Builds. Der Deployment-Job vergleicht sie nach dem Rollout mit
# github.sha und erkennt dadurch auch einen gesunden, aber veralteten Container.
RUN node scripts/write-deployment-metadata.mjs /app/dist/flipbase/browser/deployment.json

# ──────────────────────────────────────────────
# Stage 2 – Serve mit Nginx
# ──────────────────────────────────────────────
FROM nginx:stable-alpine AS production

# Custom Nginx-Konfiguration für Angular SPA-Routing
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/security-headers.conf /etc/nginx/security-headers.conf

# Build-Artefakte aus Stage 1 holen
COPY --from=build /app/dist/flipbase/browser /usr/share/nginx/html
# Statische Landingpage mitführen, damit das Ausroll-Skript sie synchronisieren kann
COPY --from=build /app/landing /usr/share/nginx/landing
# Landingpage und Sicherheitsrichtlinie stammen immer aus demselben Release.
COPY --from=build /app/deploy/Caddyfile /opt/flipbase/Caddyfile
COPY deploy/archive-app-build.py /opt/flipbase/archive-app-build.py
COPY --from=build /app/deploy/docker-compose.sniper.yml /opt/flipbase/docker-compose.sniper.yml
COPY --from=build /app/deploy/chromium-seccomp.json /opt/flipbase/chromium-seccomp.json
COPY --from=build /app/release-push-functions /opt/flipbase/push-functions
COPY --from=build /app/release-edge-functions /opt/flipbase/edge-functions
COPY --from=build /app/deploy/docker-compose.push.yml /opt/flipbase/docker-compose.push.yml
COPY --from=build /app/deploy/docker-compose.push-functions.yml /opt/flipbase/docker-compose.push-functions.yml
COPY --from=build /app/deploy/docker-compose.ai-connections.yml /opt/flipbase/docker-compose.ai-connections.yml
# Migrationsdateien gehören zum Release, sind aber niemals öffentlich erreichbar.
COPY --from=build /app/release-migrations /opt/flipbase/migrations/

# Port 80 freigeben
EXPOSE 80

# Zustandspruefung: Docker erkennt damit, ob der Server wirklich antwortet
# und nicht nur der Prozess laeuft.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3   CMD wget --quiet --tries=1 --spider http://127.0.0.1/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
