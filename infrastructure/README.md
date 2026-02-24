# Infrastructure Services

This directory contains Docker Compose configurations for running infrastructure services.

## Development Mode

For local development with hot reload:

1. Start infrastructure services only:
```bash
cd infrastructure
docker-compose up -d
```

2. Run apps locally (from project root):
```bash
npm run dev
```

This runs API on port 3001 and Web on port 3000 with hot reload enabled.

## Production Mode

For production deployment with all services in Docker:

1. Start all services (infrastructure + apps):
```bash
cd infrastructure
docker-compose -f docker-compose.yml -f docker-compose.app.yml up -d
```

## Services

- **postgres**: PostgreSQL database (port 5432)
- **redis**: Redis cache/queue (port 6379)
- **minio**: S3-compatible storage (ports 9000, 9001)
- **mediamtx**: RTMP/HLS streaming (ports 1935, 8888)

## Environment Variables

Copy `.env.example` to `.env` in the project root to configure environment variables for local development.

## Stopping Services

```bash
docker-compose down
```

To also remove volumes:
```bash
docker-compose down -v
```
