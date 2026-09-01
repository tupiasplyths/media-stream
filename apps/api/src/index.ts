import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import { ZodError } from 'zod'
import { videoRoutes } from './routes/videos'
import { uploadRoutes } from './routes/uploads'
import { streamRoutes } from './routes/streams'
import { mediaRoutes } from './routes/media'
import { embedRoutes } from './routes/embed'
import { ensureBucket } from './services/storage'
import { closeQueue } from './services/queue'
import { sweepExpiredUploadSessions } from './services/cleanup'
import prisma from './db'
import { createRedisConnection } from '@media/queue'
import minioClient from './services/storage'

const fastify = Fastify({
  logger: true,
})

const PORT = parseInt(process.env.API_PORT || '3001')

// A dependency check must never hang the health endpoint (e.g. ioredis with
// maxRetriesPerRequest:null never settles its ping while disconnected).
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`health check timed out after ${ms}ms`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

async function start() {
  // CORS
  const webOrigin = process.env.WEB_ORIGIN ? process.env.WEB_ORIGIN.split(',') : true
  await fastify.register(cors, { origin: webOrigin as any })
  await fastify.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  })
  await fastify.register(multipart)

  await ensureBucket()

  await fastify.register(videoRoutes, { prefix: '/api' })
  await fastify.register(uploadRoutes, { prefix: '/api' })
  await fastify.register(streamRoutes, { prefix: '/api' })
  await fastify.register(mediaRoutes, { prefix: '/api' })
  await fastify.register(embedRoutes, { prefix: '/api' })

  fastify.get('/health', async (request, reply) => {
    const checks: any = {}
    let ok = true

    try {
      await withTimeout(prisma.$queryRaw`SELECT 1`, 2000)
      checks.db = 'ok'
    } catch (e) {
      checks.db = 'fail'
      ok = false
    }

    try {
      const redis = createRedisConnection(process.env.REDIS_URL || 'redis://localhost:6379')
      await withTimeout(redis.ping(), 2000)
      checks.redis = 'ok'
    } catch (e) {
      checks.redis = 'fail'
      ok = false
    }

    try {
      const bucket = process.env.MINIO_BUCKET || 'media-bucket'
      const exists = await withTimeout((minioClient as any).bucketExists(bucket), 2000)
      checks.minio = exists ? 'ok' : 'fail'
      if (!exists) ok = false
    } catch (e) {
      checks.minio = 'fail'
      ok = false
    }

    const status = ok ? 'ok' : 'error'
    const code = ok ? 200 : 503
    return reply.status(code).send({ status, checks })
  })

  fastify.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: 'Validation failed', issues: error.issues })
    }
    // Fastify validation errors already have statusCode
    if ((error as any).validation) {
      return reply.status(400).send({ error: 'Validation failed', issues: (error as any).validation })
    }
    fastify.log.error(error)
    return reply.status(500).send({ error: 'Internal Server Error' })
  })

  const closeGracefully = async () => {
    try {
      clearInterval(cleanupTimer)
      await fastify.close()
      await prisma.$disconnect()
      await closeQueue()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGINT', closeGracefully)
  process.on('SIGTERM', closeGracefully)

  // reap abandoned uploads (temp/ chunk objects + session rows) hourly
  const runSweep = () =>
    sweepExpiredUploadSessions().catch((err) => fastify.log.warn({ err }, 'upload session sweep failed'))
  runSweep()
  const cleanupTimer = setInterval(runSweep, 60 * 60 * 1000)
  cleanupTimer.unref()

  await fastify.listen({ port: PORT, host: '0.0.0.0' })
  console.log(`API server running on port ${PORT}`)
}

start().catch((err) => {
  console.error(err)
  process.exit(1)
})
