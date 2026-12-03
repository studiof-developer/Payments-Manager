# la interfaz se compila aparte: React y Vite no llegan a la imagen final
FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.js ./
COPY web ./web
COPY src/dates.js ./src/dates.js
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production TZ=America/Bogota DB_PATH=/data/app.db PORT=3000
# su-exec: el volumen de Dokploy llega con dueño root; se corrige y se baja a un usuario sin privilegios
RUN apk add --no-cache su-exec
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY scripts ./scripts
COPY --from=web /app/dist ./dist
RUN mkdir -p /data
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["sh", "-c", "chown -R node:node /data && exec su-exec node node src/index.js"]
