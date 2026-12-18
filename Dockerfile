# Classradar: one container, one database file, one config file.
FROM node:24-alpine
LABEL app=classradar
WORKDIR /app
ENV NODE_ENV=production \
    TZ=Europe/Prague \
    CLASSRADAR_CONFIG=/app/config/config.json \
    CLASSRADAR_DATA=/app/data \
    CLASSRADAR_BACKUPS=/app/backups \
    PORT=8080 \
    SQLITE_TMPDIR=/tmp
COPY package.json ./
COPY server ./server
COPY public ./public
COPY scripts/admin.js ./scripts/admin.js
RUN mkdir -p /app/data /app/backups /app/config && chown -R node:node /app/data /app/backups
USER node
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/main.js"]
