# ---- build stage: full deps, prisma client, workspace builds ----
FROM node:20-slim AS build
WORKDIR /app

RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages

# lockfile-driven install of the whole workspace (reproducible)
RUN npm ci

# packages/*.dist are gitignored, so build them in-image before the api
RUN npm run build --workspace @media/types \
 && npm run build --workspace @media/queue \
 && npm run generate --workspace @media/database \
 && npm run build --workspace @media/api

# ---- runtime stage: production deps only ----
FROM node:20-slim
WORKDIR /app

RUN apt-get update -y && apt-get install -y openssl ca-certificates && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages

RUN npm ci --omit=dev

# artifacts produced in the build stage
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/packages/types/dist ./packages/types/dist
COPY --from=build /app/packages/queue/dist ./packages/queue/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist

WORKDIR /app/apps/api
EXPOSE 3001
CMD ["node", "dist/index.js"]
