# One image: the API, which also serves the built website.
FROM node:26.15.1-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci

# Used by "docker compose run --rm test".
FROM dependencies AS test
COPY . .
CMD ["sh", "-c", "npm run typecheck && npm test"]

FROM dependencies AS website
COPY frontend frontend
RUN npm run build

FROM node:26.15.1-alpine AS app
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
# The API needs only its own few libraries, not React, Vite or the test tools.
RUN npm ci --omit=dev --workspace backend
COPY backend/src backend/src
COPY --from=website /app/frontend/dist frontend/dist
# Not root: a bug in the API then has less power inside the container.
USER node
WORKDIR /app/backend
# Node.js runs TypeScript files directly, so the backend needs no build step.
CMD ["node", "src/server.ts"]
