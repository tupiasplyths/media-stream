# Media Streaming Platform

Self-hosted video/audio streaming platform with VOD + live streaming + embed support. Built with a polyglot stack: Node.js (Fastify API), Go (transcoder worker), and Next.js (web frontend).

## Features

- **VOD (Video on Demand)**: Upload videos, automatic transcoding to multiple qualities (480p, 720p, 1080p), HLS streaming
- **Chunked Uploads**: Resume interrupted uploads, support for large files (GB+)
- **Live Streaming**: RTMP ingest, HLS output via MediaMTX
- **Embed Support**: Minimal embeddable player for external sites
- **Object Storage**: MinIO for video files and streams
- **No Authentication**: Public access (auth can be added later)

## Tech Stack

- **API**: Node.js + Fastify + Prisma
- **Transcoder**: Go + FFmpeg
- **Frontend**: Next.js + React + HLS.js
- **Database**: PostgreSQL
- **Queue**: Redis + BullMQ
- **Storage**: MinIO (S3-compatible)
- **Live Streaming**: MediaMTX

## Prerequisites

- Docker & Docker Compose
- Node.js 18+ (for local development)
- Go 1.21+ (for local development)
- FFmpeg (included in Docker)

## Quick Start (Docker)

The easiest way to run the entire project is using Docker Compose.

### 1. Clone and Setup

```bash
git clone <repo-url>
cd media_streaming
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` if needed (defaults work for local development).

### 3. Start All Services

```bash
# Start infrastructure services (postgres, redis, minio, mediamtx)
cd infrastructure
docker-compose up -d

# Wait for services to be healthy (10-20 seconds)
docker-compose ps
cd ..
```

### 4. Run Database Migrations

```bash
cd packages/database
npx prisma migrate dev --name init
cd ../..
```

### 5. Start Applications (Docker or Local)

**Option A: Run apps in Docker (full containerized deployment)**
```bash
cd infrastructure
docker-compose -f docker-compose.yml -f docker-compose.app.yml up -d --build
cd ..
```

**Option B: Run apps locally (recommended for development)**
```bash
# Install dependencies
npm install

# Run all apps with hot reload
npm run dev
```

### 6. Access Services

- **Web App**: http://localhost:3000
- **API**: http://localhost:3001
- **MinIO Console**: http://localhost:9001 (minioadmin/minioadmin)
- **PostgreSQL**: localhost:5432
- **Redis**: localhost:6379
- **RTMP (Live)**: rtmp://localhost:1935/live
- **HLS (Live)**: http://localhost:8888

## Development Mode (Local)

For development with hot reload, run services in Docker and applications locally.

### 1. Start Infrastructure

```bash
cd infrastructure
docker-compose up -d
```

This starts: postgres, redis, minio, mediamtx

### 2. Install Dependencies

```bash
npm install
```

### 3. Setup Go Dependencies

```bash
cd apps/transcoder
go mod download
cd ../..
```

### 4. Run Database Migrations

```bash
cd packages/database
npx prisma migrate dev --name init
cd ../..
```

### 5. Start Development Servers

**Option A: Run all apps at once (Turbo monorepo)**
```bash
npm run dev
```

**Option B: Run apps individually (3 separate terminals)**
```bash
# Terminal 1: API Server
cd apps/api
npm run dev

# Terminal 2: Transcoder Worker
cd apps/transcoder
go run cmd/main.go

# Terminal 3: Web Frontend
cd apps/web
npm run dev
```

### 6. Development URLs

- **Web**: http://localhost:3000
- **API**: http://localhost:3001

## Production Build

### Build Docker Images

```bash
cd infrastructure
docker-compose -f docker-compose.app.yml build
```

### Build Without Docker

```bash
# Build TypeScript projects
npm run build

# Build Go transcoder
cd apps/transcoder
go build -o transcoder ./cmd/main.go
```

### Run Production Services

**Start all services (infrastructure + apps)**
```bash
cd infrastructure
docker-compose -f docker-compose.yml -f docker-compose.app.yml up -d

# View logs
docker-compose -f docker-compose.yml -f docker-compose.app.yml logs -f
```

## Usage

### Upload a Video

1. Navigate to http://localhost:3000/upload
2. Select a video file or drag and drop
3. Click "Upload" - progress bar shows chunked upload
4. Video is automatically transcoded in background
5. Once ready, view at http://localhost:3000/videos/{id}

### Live Streaming with OBS

1. Create a stream via API:
   ```bash
   curl -X POST http://localhost:3001/api/streams \
     -H "Content-Type: application/json" \
     -d '{"title":"My Stream"}'
   ```

2. Configure OBS:
   - **Server**: `rtmp://localhost:1935/live`
   - **Stream Key**: The `streamKey` from the API response

3. Start streaming in OBS

4. Watch at: `http://localhost:8888/live/{streamKey}/index.m3u8` (also listed as `playbackUrl` by the API; live/offline status is exposed on `GET /api/streams`)

### Embed Video

Use the embed player on any site:

```html
<iframe
  src="http://localhost:3000/embed/{videoId}"
  width="640"
  height="360"
  frameborder="0"
  allowfullscreen
></iframe>
```

## API Endpoints

### Videos

```
POST   /api/videos              # Create video record
GET    /api/videos              # List all videos
GET    /api/videos/:id          # Get video details
DELETE /api/videos/:id          # Delete video + files
GET    /api/videos/:id/status   # Get processing status
```

### Uploads

```
POST   /api/uploads/init        # Create upload session
PUT    /api/uploads/:id/chunk   # Upload single chunk
POST   /api/uploads/:id/complete # Finalize upload
GET    /api/uploads/:id/status  # Get upload progress
```

### Streams

```
POST   /api/streams             # Create stream + generate key
GET    /api/streams             # List streams (includes live status via MediaMTX)
GET    /api/streams/:id         # Get stream details
DELETE /api/streams/:id         # End stream
```

### Media (HLS proxy)

```
GET    /api/videos/:id/manifest             # HLS master playlist (URLs rewritten)
GET    /api/videos/:id/hls/:q/playlist.m3u8 # Variant playlist
GET    /api/videos/:id/hls/:q/:file         # HLS segment
GET    /api/videos/:id/thumbnails/:name     # Thumbnail image
```

### Embed

```
GET    /api/embed/:id/config    # JSON config for embed player
```

## Project Structure

```
media_streaming/
├── apps/
│   ├── api/                    # Node.js Fastify API
│   │   ├── src/
│   │   │   ├── routes/         # API endpoints
│   │   │   ├── services/       # Storage, queue helpers
│   │   │   └── db/             # Database connection
│   │   └── Dockerfile
│   │
│   ├── transcoder/             # Go FFmpeg worker
│   │   ├── cmd/main.go         # Entry point
│   │   ├── internal/
│   │   │   ├── config/         # Configuration
│   │   │   ├── queue/          # Redis job consumer
│   │   │   ├── processor/      # Transcoding logic
│   │   │   └── ffmpeg/         # FFmpeg wrapper
│   │   └── Dockerfile
│   │
│   └── web/                    # Next.js frontend
│       ├── app/                # Next.js App Router
│       ├── components/         # React components
│       └── Dockerfile
│
├── packages/
│   ├── database/               # Prisma schema
│   ├── types/                  # Shared TypeScript types
│   └── queue/                  # Job definitions
│
└── infrastructure/
    ├── docker-compose.yml      # Infrastructure services only
    ├── docker-compose.app.yml  # Application services
    └── mediamtx.yml            # Live streaming config
```

## Configuration

Environment variables (see `.env.example`):

```bash
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/media

# Redis (for job queue)
REDIS_URL=redis://localhost:6379

# MinIO (object storage)
MINIO_ENDPOINT=localhost:9000
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_BUCKET=media-bucket
MINIO_USE_SSL=false

# MediaMTX (live streaming)
RTMP_HOST=localhost:1935
HLS_HOST=localhost:8888

# API
API_PORT=3001

# Public URL of the API (used to build absolute media URLs returned to browsers)
API_PUBLIC_URL=http://localhost:3001

# Allowed browser origins for CORS (comma-separated; empty = allow all)
WEB_ORIGIN=http://localhost:3000

# MediaMTX control API (for live/offline status)
MTX_API_ADDRESS=localhost:9997
```

## Troubleshooting

### Database Connection Issues

```bash
cd infrastructure
docker-compose ps postgres
docker-compose logs postgres
```

### Transcoder Not Processing Jobs

```bash
# Check Redis connection
cd infrastructure
docker-compose logs redis

# Verify transcoder is running
ps aux | grep transcoder

# Check transcoder logs
cd apps/transcoder && go run cmd/main.go
```

### MinIO Connection Problems

```bash
# Check MinIO status
cd infrastructure
docker-compose logs minio

# Access MinIO console to verify bucket
# http://localhost:9001
```

### Live Stream Not Playing

```bash
# Check MediaMTX logs
cd infrastructure
docker-compose logs mediamtx

# Verify RTMP connection is receiving stream
# Look for "connection started" in MediaMTX logs
```

## Cleanup

Remove all containers and volumes:

```bash
cd infrastructure

# Stop and remove infrastructure containers
docker-compose down -v

# Stop and remove all services (including apps)
docker-compose -f docker-compose.yml -f docker-compose.app.yml down -v

# Clean node modules and builds
cd ..
make clean
```

Or manually:

```bash
cd infrastructure
docker-compose down -v
docker-compose -f docker-compose.yml -f docker-compose.app.yml down -v
cd ..
rm -rf node_modules apps/*/node_modules packages/*/node_modules
```

## Makefile Commands

```bash
make dev         # Start dev mode (infrastructure in Docker + local apps with hot reload)
make build       # Build Docker images for apps
make migrate     # Run database migrations
make clean       # Remove all containers, volumes, node_modules
make logs        # View all service logs
make docker-up   # Start everything in Docker (infrastructure + apps)
make docker-down # Stop all Docker services
```

## Development

### Adding New API Endpoints

1. Add route handler in `apps/api/src/routes/`
2. Register in `apps/api/src/index.ts`

### Modifying Database Schema

1. Edit `packages/database/schema.prisma`
2. Run migration: `cd packages/database && npx prisma migrate dev`
3. Regenerate types: `npx prisma generate`

### Adding New Transcoding Qualities

1. Update `apps/transcoder/internal/processor/processor.go` qualityConfigs
2. Update `packages/types/src/index.ts` quality types

## License

MIT
