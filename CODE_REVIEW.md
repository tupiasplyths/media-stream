# Media Streaming Platform - Code Review

**Review Date:** 2026-04-02  
**Reviewer:** OpenCode AI Agent

---

## Project Overview

This is a **Media Streaming Platform** - a self-hosted VOD (Video on Demand) and live streaming service built with a polyglot architecture:

| Component | Technology | Purpose |
|-----------|------------|---------|
| API | Node.js + Fastify | REST API for videos, uploads, streams |
| Transcoder | Go + FFmpeg | Background video processing |
| Frontend | Next.js + React | Web UI and video player |
| Database | PostgreSQL + Prisma | Data persistence |
| Queue | Redis + BullMQ | Job queuing |
| Storage | MinIO | Object storage for videos |
| Live Streaming | MediaMTX | RTMP ingest + HLS output |

---

## ✅ Strengths

### 1. Architecture & Structure
- Clean monorepo structure using **Turborepo** with workspaces
- Separation of concerns: API, transcoder, and web are independent apps
- Shared packages for types, database, and queue logic
- Well-documented with comprehensive README and implementation plan

### 2. Database Design (`packages/database/schema.prisma`)
- Proper Prisma schema with relationships
- Good use of JSON fields for flexible data (thumbnails, receivedChunks)
- Appropriate indexes and constraints (`@unique` on streamKey)
- Logical model structure: Video, Rendition, Stream, UploadSession

### 3. API Layer (`apps/api/src/`)
- Fastify framework is lightweight and performant
- Good validation using Zod schemas
- Consistent error handling patterns
- Proper file upload handling with multipart
- RESTful endpoint design

### 4. Chunked Upload Implementation
- Well-implemented resumable uploads
- 5MB chunk size is reasonable
- Upload sessions with expiration handling
- Progress tracking via received chunks array

### 5. Transcoder (`apps/transcoder/`)
- Clean Go code with proper module structure
- Efficient use of goroutines for parallel processing
- FFmpeg wrapper with proper error handling
- Multi-quality transcoding (480p, 720p, 1080p)
- HLS playlist generation with master manifest
- Thumbnail generation at multiple timestamps (5s, 15s, 30s)

### 6. Frontend (`apps/web/`)
- Next.js App Router usage
- HLS.js for adaptive video playback
- Drag & drop upload UI
- Clean component separation

### 7. Infrastructure
- Docker Compose setup for easy local development
- Multi-stage Docker builds for optimization
- Environment variable configuration
- All required services configured (postgres, redis, minio, mediamtx)

---

## ⚠️ Areas for Improvement

### 1. Security Concerns

| Issue | Location | Severity | Details |
|-------|----------|----------|---------|
| No authentication | All apps | High | Public access to all endpoints |
| No rate limiting | API routes | High | Vulnerable to abuse |
| Weak file validation | `uploads.ts` | Medium | MIME type only, easily spoofed |
| No file size limits | `uploads.ts` | Medium | Could exhaust storage |
| Permissive CORS | `index.ts:16` | Low | `origin: true` allows all origins |

**Recommendation:**
```typescript
// Add file validation
const ALLOWED_TYPES = ['video/mp4', 'video/webm', 'video/ogg']
const MAX_FILE_SIZE = 10 * 1024 * 1024 * 1024 // 10GB

// Add rate limiting
await fastify.register(import('@fastify/rate-limit'), {
  max: 100,
  timeWindow: '1 minute'
})
```

### 2. Error Handling Issues

**Current State:**
```typescript
// From UploadForm.tsx - Silent failures
} catch (error) {
  console.error('Upload failed:', error)  // Only logs, no user feedback
}
```

**Problems:**
- Frontend doesn't show user-friendly error messages
- Users don't know if upload failed or why
- Go transcoder lacks retry logic for transient failures
- API returns generic 500 errors without details

**Recommendation:** Implement error boundaries and user notifications.

### 3. 🔴 CRITICAL: Queue System Mismatch

**This is the biggest architectural issue.**

**API uses BullMQ** (`apps/api/src/services/queue.ts`):
```typescript
import { createTranscodeQueue } from '@media/queue'
// BullMQ uses Redis with metadata: job.id, job.data, job.opts
```

**Transcoder uses raw Redis BRPOP** (`apps/transcoder/internal/queue/queue.go`):
```go
result, err := q.client.BRPop(q.ctx, 0, "transcode").Result()
// Expects simple list operations: LPUSH/BRPOP
```

**Problem:** These are incompatible!
- BullMQ stores jobs in Redis with a specific format: `bull:transcode:id`
- BullMQ uses multiple keys for job state management
- Go code expects simple JSON payloads in a list

**Impact:** Jobs queued by the API will never be processed by the transcoder.

**Solutions:**
1. **Option A:** Make Go transcoder use BullMQ's Redis protocol (complex)
2. **Option B:** Switch both to a simple Redis pub/sub approach
3. **Option C:** Use a message queue like RabbitMQ or NATS

**Recommended Fix (Option B):**
```typescript
// In apps/api/src/services/queue.ts
import Redis from 'ioredis'
const redis = new Redis(process.env.REDIS_URL)

export async function addTranscodeJob(data: TranscodeJob) {
  return redis.lpush('transcode', JSON.stringify(data))
}
```

### 4. Database Transaction Issues

**Upload Completion Race Condition:**
```typescript
// uploads.ts:99-121
await uploadFile(sourcePath, combinedBuffer, 'video/mp4')
await prisma.video.update({...}) // Could fail after MinIO succeeds
await addTranscodeJob({...})      // Could fail after DB update
```

**Transcoder Updates:**
```go
// processor.go:225-251
// Not using transaction for multi-table update
tx.Exec(ctx, "UPDATE videos...")
tx.Exec(ctx, "INSERT INTO renditions...") // Could partially fail
```

### 5. FFmpeg Duration Detection Bug

**Current Code (Broken):** (`apps/transcoder/internal/ffmpeg/ffmpeg.go:56-76`)
```go
func (f *FFmpeg) GetDuration(input string) (float64, error) {
    args := []string{"-i", input, "-f", "null", "-"}
    // ffmpeg writes duration to stderr, not stdout
    // fmt.Sscanf won't find it in stdout
}
```

**Fix:**
```go
func (f *FFmpeg) GetDuration(input string) (float64, error) {
    cmd := exec.Command("ffprobe", 
        "-v", "error", 
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        input)
    output, err := cmd.Output()
    if err != nil {
        return 0, err
    }
    duration, err := strconv.ParseFloat(strings.TrimSpace(string(output)), 64)
    return duration, err
}
```

### 6. Missing Features

Per README checklist, these are not implemented:
- [ ] `GET /api/embed/:id/config` endpoint
- [ ] Proper video deletion (renditions not cleaned from MinIO)
- [ ] Upload resume on client side
- [ ] Stream status tracking (online/offline detection)

### 7. Type Safety Issues

```typescript
// apps/api/src/services/queue.ts:8-13
export async function addTranscodeJob(data: any) {  // ❌ Should be TranscodeJob
  return transcodeQueue.add('transcode', data)
}
```

### 8. Docker Configuration

**Web Dockerfile Issues:**
```dockerfile
# Current - won't work for static export
RUN npm run build
CMD ["npm", "start"]
# Missing: next.config.js needs output: 'standalone' or 'export'
```

**Missing Health Checks:**
```yaml
# Add to docker-compose.yml
healthcheck:
  test: ["CMD", "pg_isready", "-U", "postgres"]
  interval: 10s
  timeout: 5s
  retries: 5
```

---

## 🔧 Critical Bugs to Fix

### Priority 1 (Production Blockers)

| Bug | File | Fix Complexity |
|-----|------|----------------|
| Queue system incompatibility | `queue.ts`, `queue.go` | Medium |
| FFmpeg duration detection | `ffmpeg.go` | Low |
| Database transaction safety | `uploads.ts`, `processor.go` | Medium |
| File type validation | `uploads.ts` | Low |

### Priority 2 (High Priority)

| Issue | File | Recommendation |
|-------|------|----------------|
| No error feedback | `UploadForm.tsx` | Add toast notifications |
| Missing embed endpoint | `streams.ts` | Add route handler |
| Memory usage on upload | `uploads.ts:93-99` | Stream instead of buffer |

### Priority 3 (Medium Priority)

| Issue | File | Recommendation |
|-------|------|----------------|
| No retry logic | `queue.go` | Add exponential backoff |
| CORS too permissive | `index.ts:16` | Restrict origins |
| Hardcoded values | `processor.go:104-111` | Move to config |

---

## 📋 Recommendations by Priority

### Priority 1 (Critical) - Fix Before Production

- [ ] **Fix queue system compatibility** - Use consistent Redis approach
- [ ] **Fix ffmpeg duration detection** - Use ffprobe with JSON output
- [ ] **Add file type validation** - Check magic numbers, not just MIME
- [ ] **Add file size limits** - Enforce max upload size
- [ ] **Wrap upload completion in transaction** - Ensure atomicity

### Priority 2 (High)

- [ ] **Add rate limiting** - Protect API from abuse
- [ ] **Implement embed endpoint** - Complete the feature
- [ ] **Add proper error handling** - User-friendly messages
- [ ] **Add retry logic** - Handle transient failures
- [ ] **Add health check endpoints** - For monitoring

### Priority 3 (Medium)

- [ ] **Add authentication** - Even simple API key auth
- [ ] **Implement upload resume** - Client-side retry
- [ ] **Add metrics/logging** - Prometheus or similar
- [ ] **Add correlation IDs** - For request tracing
- [ ] **Configure CORS properly** - Don't allow all origins

### Priority 4 (Low)

- [ ] **Add CDN integration** - CloudFront/CloudFlare
- [ ] **Implement WebRTC** - Lower latency live streaming
- [ ] **Add adaptive bitrate** - Client-side quality selection
- [ ] **Add video analytics** - View counts, popular videos

---

## 📊 Code Quality Metrics

| Aspect | Score | Notes |
|--------|-------|-------|
| Architecture | 8/10 | Clean separation, good patterns |
| Code Quality | 7/10 | Well-structured, some type issues |
| Security | 4/10 | No auth, weak validation |
| Testing | 0/10 | No tests found |
| Documentation | 9/10 | Excellent README and plan |
| Production Ready | 4/10 | Critical bugs need fixing |

---

## 🎨 Code Style Observations

### Positive Patterns
- Consistent use of async/await in TypeScript
- Proper error wrapping in Go
- Good variable naming throughout
- Clear separation of concerns

### Areas for Improvement
- Some TypeScript `any` types should be stricter
- Go error messages could be more descriptive
- Magic numbers should be constants (chunk size, bitrates)
- Missing function documentation/comments

---

## 📝 Files Reviewed

### API (`apps/api/`)
- [x] `src/index.ts` - Main entry point
- [x] `src/routes/videos.ts` - Video CRUD
- [x] `src/routes/uploads.ts` - Chunked upload logic
- [x] `src/routes/streams.ts` - Live streaming
- [x] `src/services/storage.ts` - MinIO integration
- [x] `src/services/queue.ts` - BullMQ integration
- [x] `src/db/index.ts` - Prisma client setup

### Transcoder (`apps/transcoder/`)
- [x] `cmd/main.go` - Entry point
- [x] `internal/config/config.go` - Configuration
- [x] `internal/queue/queue.go` - Redis consumer
- [x] `internal/ffmpeg/ffmpeg.go` - FFmpeg wrapper
- [x] `internal/processor/processor.go` - Transcoding logic

### Web (`apps/web/`)
- [x] `app/page.tsx` - Home page
- [x] `app/upload/page.tsx` - Upload page
- [x] `app/videos/page.tsx` - Video list
- [x] `app/videos/[id]/page.tsx` - Video detail
- [x] `app/embed/[id]/page.tsx` - Embed player
- [x] `components/VideoPlayer.tsx` - HLS player
- [x] `components/UploadForm.tsx` - Upload UI

### Shared Packages (`packages/`)
- [x] `database/schema.prisma` - Database schema
- [x] `types/src/index.ts` - TypeScript types
- [x] `queue/src/jobs.ts` - BullMQ definitions

### Infrastructure
- [x] `infrastructure/docker-compose.yml` - Base services
- [x] `infrastructure/docker-compose.app.yml` - App services
- [x] `infrastructure/mediamtx.yml` - Live streaming config

### Configuration
- [x] `package.json` - Root monorepo config
- [x] `turbo.json` - Turbo configuration
- [x] `Makefile` - Build automation
- [x] `.env.example` - Environment template

---

## 🎯 Conclusion

This is a **well-architected project** with good separation of concerns and clear documentation. However, it has **one critical blocker** (queue system incompatibility) that prevents it from working end-to-end, along with several security and reliability issues that should be addressed before production deployment.

### Overall Assessment

| Category | Rating |
|----------|--------|
| Code Structure | ⭐⭐⭐⭐⭐ (5/5) |
| Functionality | ⭐⭐⭐⭐⭐ (3/5) |
| Security | ⭐⭐⭐⭐⭐ (2/5) |
| Production Ready | ⭐⭐⭐⭐⭐ (2/5) |
| Documentation | ⭐⭐⭐⭐⭐ (5/5) |

**Recommendation:** Fix the queue system bug first, then address security concerns before deploying to production.
