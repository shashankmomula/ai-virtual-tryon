# Single image, two roles: the CMD decides whether this container is the API
# or the worker. Compose (and later, two ECS services) override it.
FROM node:20-slim AS base
WORKDIR /app
# sharp ships prebuilt binaries but needs libvips' runtime deps on slim images.
RUN apt-get update \
  && apt-get install -y --no-install-recommends dumb-init \
  && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY worker ./worker

USER node
EXPOSE 8080

# Override with ["node", "worker/index.js"] to run this image as the worker.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "src/server.js"]
