import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import prisma from '../db'
import { uploadFile, downloadFile, deletePrefix } from '../services/storage'
import { addTranscodeJob } from '../services/queue'
import { v4 as uuidv4 } from 'uuid'

const initUploadSchema = z.object({
  fileName: z.string(),
  fileSize: z.number(),
  mimeType: z.string(),
})

const CHUNK_SIZE = 5 * 1024 * 1024

export async function uploadRoutes(fastify: FastifyInstance) {
  fastify.post('/uploads/init', async (request: FastifyRequest, reply: FastifyReply) => {
    const data = initUploadSchema.parse(request.body)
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
    async (
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply
    ) => {
      const chunkIndex = parseInt(request.headers['x-chunk-index'] as string)
      const chunk = await request.file()

      if (!chunk) {
        return reply.status(400).send({ error: 'No chunk data' })
      }

      const buffer = await chunk.toBuffer()
      await uploadFile(
        `temp/${request.params.id}/chunk_${chunkIndex}`,
        buffer,
        'application/octet-stream'
      )

      const session = await prisma.uploadSession.update({
        where: { id: request.params.id },
        data: {
          receivedChunks: {
            push: chunkIndex,
          },
        },
      })

      return { received: session.receivedChunks as number[], total: session.totalChunks }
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

      const chunks: Buffer[] = []
      for (let i = 0; i < session.totalChunks; i++) {
        const buffer = await downloadFile(`temp/${request.params.id}/chunk_${i}`)
        chunks.push(buffer)
      }

      const combinedBuffer = Buffer.concat(chunks)
      const sourcePath = `videos/${session.videoId}/source/original.mp4`
      await uploadFile(sourcePath, combinedBuffer, 'video/mp4')

      await prisma.video.update({
        where: { id: session.videoId },
        data: { sourcePath, status: 'processing' },
      })

      await addTranscodeJob({
        videoId: session.videoId,
        sourcePath,
        qualities: ['480p', '720p', '1080p'],
      })

      await deletePrefix(`temp/${request.params.id}`)
      await prisma.uploadSession.update({
        where: { id: request.params.id },
        data: { status: 'complete' },
      })

      return { success: true, videoId: session.videoId }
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
