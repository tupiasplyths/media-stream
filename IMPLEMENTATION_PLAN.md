# Media Streaming Platform - Implementation Plan

Self-hosted video/audio streaming platform with VOD + live streaming + embed support. No auth initially. Polyglot stack (Node.js API, Go transcoder, Next.js web).

---

## 1. Project Structure

```
media_streaming/
├── apps/
│   ├── api/                    # Node.js Fastify API
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── routes/
│   │   │   │   ├── videos.ts
│   │   │   │   ├── uploads.ts
│   │   │   │   └── streams.ts
│   │   │   ├── services/
│   │   │   │   ├── storage.ts
│   │   │   │   └── queue.ts
│   │   │   └── db/
│   │   │       ├── index.ts
│   │   │       └── schema.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   ├── transcoder/             # Go worker
│   │   ├── cmd/main.go
│   │   ├── internal/
│   │   │   ├── config/
│   │   │   ├── queue/
│   │   │   ├── processor/
│   │   │   └── ffmpeg/
│   │   ├── go.mod
│   │   └── go.sum
│   │
│   └── web/                    # Next.js frontend
│       ├── app/
│       │   ├── page.tsx
│       │   ├── upload/page.tsx
│       │   ├── videos/[id]/page.tsx
│       │   └── embed/[id]/page.tsx
│       ├── components/
│       │   ├── VideoPlayer.tsx
│       │   └── UploadForm.tsx
│       ├── package.json
│       └── next.config.js
│
├── packages/
│   ├── database/               # Prisma schema
│   │   ├── schema.prisma
│   │   └── package.json
│   ├── types/                  # Shared types
│   │   ├── src/index.ts
│   │   └── package.json
│   └── queue/                  # Job definitions
│       ├── src/jobs.ts
│       └── package.json
│
├── infrastructure/
│   ├── docker-compose.yml
│   ├── mediamtx.yml
│   └── prometheus.yml
│
├── turbo.json
├── package.json
├── Makefile
└── .env.example
```

---

## 2. Infrastructure (docker-compose.yml)

**Services Required:**
- **postgres**: PostgreSQL 16, port 5432
- **redis**: Redis 7, port 6379
- **minio**: Object storage, ports 9000 (API) + 9001 (Console)
- **mediamtx**: RTMP/HLS streaming, ports 1935 (RTMP), 8888 (HLS)
- **api**: Node.js app, port 3001
- **transcoder**: Go worker (no exposed port)
- **web**: Next.js, port 3000

**Volumes:**
- postgres_data
- minio_data
- mediamtx_data

**Network:** media_network

---

## 3. Database Schema (Prisma)

```prisma
model Video {
  id          String   @id @default(uuid())
  title       String
  description String?
  status      String   @default("pending") // pending, processing, ready, failed
  sourcePath  String?  // Original file path in MinIO
  manifestUrl String?  // HLS .m3u8 URL
  duration    Int?     // Seconds
  thumbnails  Json?    // {small: "url", medium: "url", large: "url"}
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  
  renditions  Rendition[]
  
  @@map("videos")
}

model Rendition {
  id       String @id @default(uuid())
  videoId  String
  quality  String // 480p, 720p, 1080p
  codec    String // h264, h265
  bitrate  Int
  filePath String
  status   String @default("pending")
  video    Video  @relation(fields: [videoId], references: [id])
  
  @@map("renditions")
}

model Stream {
  id           String   @id @default(uuid())
  title        String
  streamKey    String   @unique
  status       String   @default("offline") // offline, live
  ingestUrl    String   // RTMP URL
  playbackUrl  String?  // HLS URL
  startedAt    DateTime?
  endedAt      DateTime?
  createdAt    DateTime @default(now())
  
  @@map("streams")
}

model UploadSession {
  id           String   @id @default(uuid())
  videoId      String
  totalChunks  Int
  chunkSize    Int
  receivedChunks Json  @default("[]")
  status       String   @default("pending") // pending, complete, expired
  expiresAt    DateTime
  createdAt    DateTime @default(now())
  
  @@map("upload_sessions")
}
```

---

## 4. API Endpoints (Fastify)

**Videos:**
```
POST   /api/videos              # Create video record
GET    /api/videos              # List all videos
GET    /api/videos/:id          # Get video details
DELETE /api/videos/:id          # Delete video + files
GET    /api/videos/:id/status   # Get processing status
```

**Uploads (Chunked):**
```
POST   /api/uploads/init        # Create upload session
PUT    /api/uploads/:id/chunk   # Upload single chunk
POST   /api/uploads/:id/complete # Finalize upload
GET    /api/uploads/:id/status  # Get upload progress
```

**Streams (Live):**
```
POST   /api/streams             # Create stream + generate key
GET    /api/streams             # List streams
GET    /api/streams/:id         # Get stream details
DELETE /api/streams/:id         # End stream
```

**Embed:**
```
GET    /api/embed/:id/config    # JSON config for embed player
```

---

## 5. Queue Jobs (BullMQ)

**Job Types:**
```typescript
// packages/types/src/jobs.ts
export const JOB_TRANSCODE = 'transcode'
export const JOB_THUMBNAIL = 'thumbnail'

interface TranscodeJob {
  videoId: string
  sourcePath: string
  qualities: ('480p' | '720p' | '1080p')[]
}

interface ThumbnailJob {
  videoId: string
  sourcePath: string
  timestamps: number[] // e.g., [5, 15, 30] seconds
}
```

---

## 6. Go Transcoder Logic

**Main Process:**
1. Connect to Redis, listen to `transcode` queue
2. On job received:
   - Download source file from MinIO (or read directly)
   - Run ffprobe to get metadata (duration, resolution)
   - Generate thumbnails at 5s, 15s, 30s
   - Transcode to 480p, 720p, 1080p (parallel using goroutines)
   - Create HLS segments for each quality
   - Generate master .m3u8 playlist
   - Upload all to MinIO
   - Update PostgreSQL video record (status=ready, manifestUrl)
   - Create rendition records

**FFmpeg Commands:**
```bash
# Transcode to specific quality
ffmpeg -i input.mp4 -c:v libx264 -b:v {bitrate} -s {resolution} \
       -c:a aac -b:a 128k -hls_time 10 -hls_playlist_type vod \
       -hls_segment_string "seg_%03d.ts" output.m3u8

# Generate thumbnail
ffmpeg -i input.mp4 -ss {timestamp} -vframes 1 -q:v 2 thumb.jpg
```

---

## 7. Chunked Upload Logic

**Flow:**
1. Client calls `/init` with `fileName`, `fileSize`, `mimeType`
2. Server creates `UploadSession` with:
   - `totalChunks = ceil(fileSize / chunkSize)`
   - `chunkSize = 5MB`
   - `expiresAt = now + 24h`
   - Returns `{ sessionId, chunkSize, totalChunks }`
3. Client uploads chunks via `PUT /uploads/:id/chunk`:
   - Headers: `X-Chunk-Index: 0`, `Content-Type: application/octet-stream`
   - Body: raw chunk bytes
4. Server stores chunk in MinIO at `temp/{sessionId}/chunk_{index}`
5. Server updates `receivedChunks` array
6. Client calls `/complete` when all chunks uploaded
7. Server assembles chunks into single file:
   - Concatenate all chunks in order
   - Move to `videos/{videoId}/source/original.mp4`
   - Create transcoding job
   - Delete temp chunks

---

## 8. Live Streaming Setup (MediaMTX)

**mediamtx.yml Config:**
```yaml
paths:
  all:
    source: publisher
    sourceOnDemand: no
    
hlsAddress: :8888
rtmpAddress: :1935

# Record streams to MinIO
record: yes
recordPath: /data/streams/%Y-%m-%d/%H-%M-%S
recordFormat: fmp4
```

**Stream Flow:**
1. API generates unique `streamKey` (random 16-char string)
2. User configures OBS with:
   - RTMP URL: `rtmp://server:1935/stream`
   - Stream Key: `{streamKey}`
3. MediaMTX receives stream, outputs HLS at:
   - `http://server:8888/stream/{streamKey}/index.m3u8`
4. API tracks status by checking if HLS manifest exists

---

## 9. Frontend Components

**VideoPlayer.tsx:**
- Uses Video.js with HLS support
- Props: `src` (HLS URL), `poster` (thumbnail)
- Features: quality selector, fullscreen, volume

**UploadForm.tsx:**
- Chunked upload implementation
- Progress bar (chunk-based)
- Drag & drop support
- Resume on failure

**Embed Page:**
- Minimal HTML, just player
- Responsive (100% width)
- No external dependencies beyond player

---

## 10. MinIO Bucket Structure

```
media-bucket/
├── videos/
│   └── {videoId}/
│       ├── source/
│       │   └── original.mp4
│       ├── thumbnails/
│       │   ├── thumb_5s.jpg
│       │   ├── thumb_15s.jpg
│       │   └── thumb_30s.jpg
│       └── hls/
│           ├── master.m3u8
│           ├── 480p/
│           │   ├── playlist.m3u8
│           │   └── seg_*.ts
│           ├── 720p/
│           └── 1080p/
├── temp/
│   └── {sessionId}/
│       └── chunk_*
└── streams/
    └── {streamKey}/
        └── *.m3u8, *.ts
```

---

## 11. Environment Variables

```bash
# Database
DATABASE_URL=postgresql://user:pass@postgres:5432/media

# Redis
REDIS_URL=redis://redis:6379

# MinIO
MINIO_ENDPOINT=minio:9000
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_BUCKET=media-bucket
MINIO_USE_SSL=false

# MediaMTX
RTMP_HOST=localhost:1935
HLS_HOST=localhost:8888

# API
API_PORT=3001
```

---

## 12. Makefile Commands

```makefile
dev:
	docker-compose up -d
	cd apps/api && npm run dev
	cd apps/web && npm run dev
	cd apps/transcoder && go run cmd/main.go

build:
	docker-compose build

migrate:
	cd packages/database && npx prisma migrate dev

clean:
	docker-compose down -v
	rm -rf node_modules apps/*/node_modules

logs:
	docker-compose logs -f
```

---

## 13. Implementation Order for Agents

| Step | What | Dependencies |
|------|------|--------------|
| 1 | Create project structure (mkdir all dirs) | None |
| 2 | Create root package.json + turbo.json | Step 1 |
| 3 | Create .env.example | Step 1 |
| 4 | Create docker-compose.yml | Step 1 |
| 5 | Create packages/database/schema.prisma | Step 4 |
| 6 | Create packages/types/src/index.ts | Step 1 |
| 7 | Create packages/queue/src/jobs.ts | Step 2 |
| 8 | Create apps/api/ skeleton + package.json | Step 2 |
| 9 | Create apps/api/src/db/index.ts | Steps 5, 8 |
| 10 | Create apps/api/src/services/storage.ts | Step 4, 8 |
| 11 | Create apps/api/src/services/queue.ts | Step 7, 8 |
| 12 | Create apps/api/src/routes/videos.ts | Steps 9, 10, 11 |
| 13 | Create apps/api/src/routes/uploads.ts | Steps 9, 10, 11 |
| 14 | Create apps/api/src/routes/streams.ts | Steps 9, 10, 11 |
| 15 | Create apps/api/src/index.ts | Steps 12-14 |
| 16 | Create apps/transcoder/go.mod | Step 1 |
| 17 | Create apps/transcoder internal packages | Step 16 |
| 18 | Create apps/transcoder/cmd/main.go | Step 17 |
| 19 | Create infrastructure/mediamtx.yml | Step 4 |
| 20 | Create apps/web/ Next.js skeleton | Step 2 |
| 21 | Create apps/web/components/VideoPlayer.tsx | Step 20 |
| 22 | Create apps/web/components/UploadForm.tsx | Step 20 |
| 23 | Create apps/web/app pages | Steps 20-22 |
| 24 | Create Makefile | Step 1 |

---

## 14. Key Libraries

**Node.js (API):**
- fastify
- @fastify/cors, @fastify/multipart
- @prisma/client
- bullmq
- minio
- zod
- uuid

**Go (Transcoder):**
- github.com/redis/go-redis/v9
- github.com/minio/minio-go/v7
- github.com/jackc/pgx/v5

**Next.js (Web):**
- next
- react, react-dom
- video.js
- hls.js
- axios

---

## 15. Testing Checklist

- [ ] Upload small video (10MB), verify transcoding
- [ ] Upload large video (2GB+), verify chunked upload
- [ ] Play HLS stream in browser
- [ ] Start live stream from OBS, verify HLS output
- [ ] Embed video on external HTML page
- [ ] Delete video, verify files removed from MinIO
- [ ] Resume interrupted upload
