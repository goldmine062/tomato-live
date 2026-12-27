# Multi-stage Dockerfile for Tomato Live (API, Worker, Tests, Simulator)
FROM node:20-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json ./
RUN npm install

FROM deps AS build
COPY tsconfig.json eslint.config.mjs vitest.config.ts ./
COPY migrations ./migrations
COPY src ./src
COPY tests ./tests
RUN npm run build

FROM base AS test
ENV NODE_ENV=test
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json eslint.config.mjs vitest.config.ts ./
COPY migrations ./migrations
COPY src ./src
COPY tests ./tests
COPY --from=build /app/dist ./dist
CMD ["npm", "test"]

FROM base AS runtime
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser
EXPOSE 3000
CMD ["node", "dist/server.js"]
