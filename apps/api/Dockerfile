FROM node:20-slim

WORKDIR /app

RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY package.json ./
COPY apps ./apps
COPY packages ./packages

RUN npm install --workspaces --production=false

RUN cd /app/packages/database && npx -y prisma generate

WORKDIR /app/apps/api
RUN npm run build

EXPOSE 3001
CMD ["npm", "start"]
