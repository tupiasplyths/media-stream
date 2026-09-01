import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import prisma from '../db'
import { uploadFile, deletePrefix, composeObjects, getObjectStream } from '../services/storage'
import minioClient from '../services/storage'
import { addTranscodeJob } from '../services/queue'
import { v4 as uuidv4 } from 'uuid'
import * as Minio from 'minio'
import { PassThrough } from 'stream'

const initUploadSchema = z.object({
  fileName: z.string(),
  fileSize: z.number(),
  mimeType: z.string(),
})

const CHUNK_SIZE = 5 * 1024 * 1024
const MAX_FILE_SIZE = 10 * 1024 * 1024 * 1024 // 10GB
const ALLOWED_MIMES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska']

// Sessions currently being assembled. Guards against concurrent /complete
// calls double-assembling and double-enqueueing transcode jobs. Safe because
// the API runs as a single replica.
const assemblingSessions = new Set<string>()

export async function uploadRoutes(fastify: FastifyInstance) {
  fastify.post('/uploads/init', async (request: FastifyRequest, reply: FastifyReply) => {
    const data = initUploadSchema.parse(request.body)

    if (data.fileSize > MAX_FILE_SIZE) {
      return reply.status(400).send({ error: `File too large. Max ${MAX_FILE_SIZE} bytes` })
    }
    if (!ALLOWED_MIMES.includes(data.mimeType)) {
      return reply.status(400).send({ error: 'Unsupported mimeType' })
    }

    const sessionId = uuidv4()
    const totalChunks = Math.ceil(data.fileSize / CHUNK_SIZE)

    const video = await prisma.video.create({
      data: {
        title: data.fileName,
        status: 'pending',
      },
    })

    const session = await prisma.uploadSession.create({
      data: {
        id: sessionId,
        videoId: video.id,
        totalChunks,
        chunkSize: CHUNK_SIZE,
        receivedChunks: [],
        status: 'pending',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    })

    return {
      sessionId,
      videoId: video.id,
      chunkSize: CHUNK_SIZE,
      totalChunks,
    }
  })

  fastify.put<{ Params: { id: string } }>(
    '/uploads/:id/chunk',
    {
      config: {
        rateLimit: { max: 5000, timeWindow: '1 minute' },
      },
    },
    async (
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply
    ) => {
      const session = await prisma.uploadSession.findUnique({
        where: { id: request.params.id },
      })
      if (!session) {
        return reply.status(404).send({ error: 'Session not found' })
      }
      if (session.expiresAt < new Date()) {
        return reply.status(400).send({ error: 'Session expired' })
      }
      if (session.status === 'complete') {
        return reply.status(400).send({ error: 'Session already complete' })
      }

      const chunkIndexRaw = request.headers['x-chunk-index'] as string
      const chunkIndex = parseInt(chunkIndexRaw)
      if (isNaN(chunkIndex) || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.totalChunks) {
        return reply.status(400).send({ error: 'Invalid chunk index' })
      }

      const chunk = await request.file({ limits: { fileSize: CHUNK_SIZE } })

      if (!chunk) {
        return reply.status(400).send({ error: 'No chunk data' })
      }

      let buffer: Buffer
      try {
        buffer = await chunk.toBuffer()
      } catch {
        return reply.status(413).send({ error: `Chunk too large (max ${CHUNK_SIZE} bytes)` })
      }

      await uploadFile(
        `temp/${request.params.id}/chunk_${chunkIndex}`,
        buffer,
        'application/octet-stream'
      )

      // Atomic idempotent append: parallel chunk PUTs must not clobber each
      // other's entries via read-modify-write (jsonb || dedupes via @>).
      const marker = JSON.stringify([chunkIndex])
      const rows = await prisma.$queryRaw<Array<{ receivedChunks: number[] }>>`
        UPDATE "upload_sessions"
        SET "receivedChunks" = CASE WHEN "receivedChunks" @> ${marker}::jsonb
            THEN "receivedChunks"
            ELSE "receivedChunks" || ${marker}::jsonb END
        WHERE "id" = ${request.params.id}
        RETURNING "receivedChunks"
      `
      const received = rows[0]?.receivedChunks ?? []

      return { received, total: session.totalChunks }
    }
  )

  fastify.post<{ Params: { id: string } }>(
    '/uploads/:id/complete',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const session = await prisma.uploadSession.findUnique({
        where: { id: request.params.id },
      })

      if (!session) {
        return reply.status(404).send({ error: 'Session not found' })
      }
      if (session.status === 'complete') {
        return reply.status(400).send({ error: 'Session already complete' })
      }
      if (assemblingSessions.has(request.params.id)) {
        return reply.status(409).send({ error: 'Assembly already in progress' })
      }
      assemblingSessions.add(request.params.id)

      try {
        const received = (session.receivedChunks as number[]) || []
        const missing: number[] = []
        for (let i = 0; i < session.totalChunks; i++) {
          if (!received.includes(i)) missing.push(i)
        }
        if (missing.length > 0) {
          return reply.status(400).send({ error: 'Missing chunks', missing })
        }

        const sourcePath = `videos/${session.videoId}/source/original.mp4`
        const partPaths = Array.from({ length: session.totalChunks }, (_, i) => `temp/${request.params.id}/chunk_${i}`)

        // Try composeObjects; if it fails, fall back to streaming the chunks
        // through the API into a single object.
        try {
          await composeObjects(sourcePath, partPaths)
        } catch (e) {
          const BUCKET = process.env.MINIO_BUCKET!
          const pass = new PassThrough()
          const putPromise = Promise.resolve(
            (minioClient as any).putObject(BUCKET, sourcePath, pass, undefined, { 'Content-Type': 'video/mp4' })
          )
          // If we bail out before the piping completes, settle putPromise so
          // its rejection can never become an unhandledRejection.
          putPromise.catch(() => {})
          try {
            for (let i = 0; i < partPaths.length; i++) {
              const s = await getObjectStream(partPaths[i])
              try {
                await new Promise<void>((resolve, reject) => {
                  s.on('error', reject)
                  s.on('end', resolve)
                  s.pipe(pass, { end: false })
                })
              } finally {
                s.destroy()
              }
            }
            pass.end()
            await putPromise
          } catch (fallbackErr) {
            pass.destroy()
            return reply.status(500).send({ error: 'Failed to assemble file' })
          }
        }

        await prisma.video.update({
          where: { id: session.videoId },
          data: { sourcePath, status: 'processing' },
        })

        try {
          await addTranscodeJob({
            videoId: session.videoId,
            sourcePath,
            qualities: ['480p', '720p', '1080p'],
          })
        } catch (err) {
          await prisma.video.update({
            where: { id: session.videoId },
            data: { status: 'failed' },
          })
          return reply.status(502).send({ error: 'Failed to enqueue transcode job' })
        }

        await deletePrefix(`temp/${request.params.id}`)
        await prisma.uploadSession.update({
          where: { id: request.params.id },
          data: { status: 'complete' },
        })

        return { success: true, videoId: session.videoId }
      } finally {
        assemblingSessions.delete(request.params.id)
      }
    }
  )

  fastify.get<{ Params: { id: string } }>(
    '/uploads/:id/status',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const session = await prisma.uploadSession.findUnique({
        where: { id: request.params.id },
      })

      if (!session) {
        return reply.status(404).send({ error: 'Session not found' })
      }

      return {
        sessionId: session.id,
        totalChunks: session.totalChunks,
        receivedChunks: session.receivedChunks as number[],
        status: session.status,
      }
    }
  )
}
