# ---- deps + build stage ----
FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages

RUN npm ci

ARG NEXT_PUBLIC_API_URL=http://localhost:3001
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

RUN npm run build --workspace @media/web

# ---- runtime stage ----
FROM node:20-alpine
WORKDIR /app/apps/web
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages

RUN npm ci --omit=dev

COPY apps/web/next.config.js ./
COPY --from=build /app/apps/web/.next ./.next

EXPOSE 3000

CMD ["npx", "next", "start"]
