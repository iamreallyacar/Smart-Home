FROM node:24-slim AS build

WORKDIR /app

# Copy workspace manifests first for layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/

RUN npm ci

# Copy source code and build all workspaces
COPY shared/ shared/
COPY server/ server/
COPY web/ web/

RUN npm run build

FROM node:24-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV DB_PATH=/app/data/smart-home.db
ENV STATIC_DIR=/app/web/dist

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/

RUN npm ci --omit=dev

COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist

RUN mkdir -p /app/data && chown -R node:node /app /app/data

USER node

EXPOSE 3001

CMD ["node", "server/dist/index.js"]
