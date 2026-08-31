import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import prisma from '../db'
import { deletePrefix } from '../services/storage'
import { addTranscodeJob } from '../services/queue'

const createVideoSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
})

export async function videoRoutes(fastify: FastifyInstance) {
  fastify.post('/videos', async (request: FastifyRequest, reply: FastifyReply) => {
    const data = createVideoSchema.parse(request.body)
    const video = await prisma.video.create({
      data: {
        title: data.title,
        description: data.description,
        status: 'pending',
      },
    })
    return reply.status(201).send(video)
  })

  fastify.get('/videos', async () => {
    return prisma.video.findMany({
      orderBy: { createdAt: 'desc' },
      include: { renditions: true },
    })
  })

  fastify.get<{ Params: { id: string } }>(
    '/videos/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const video = await prisma.video.findUnique({
        where: { id: request.params.id },
        include: { renditions: true },
      })
      if (!video) {
        return reply.status(404).send({ error: 'Video not found' })
      }
      return video
    }
  )

  fastify.delete<{ Params: { id: string } }>(
    '/videos/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const video = await prisma.video.findUnique({
        where: { id: request.params.id },
      })
      if (!video) {
        return reply.status(404).send({ error: 'Video not found' })
      }

      try {
        if (video.sourcePath) {
          await deletePrefix(`videos/${request.params.id}`)
        }

        await prisma.rendition.deleteMany({ where: { videoId: request.params.id } })
        await prisma.video.delete({ where: { id: request.params.id } })

        return { success: true }
      } catch (e) {
        return reply.status(500).send({ error: 'Failed to delete video' })
      }
    }
  )

  fastify.get<{ Params: { id: string } }>(
    '/videos/:id/status',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const video = await prisma.video.findUnique({
        where: { id: request.params.id },
        select: { id: true, title: true, status: true, manifestUrl: true },
      })
      if (!video) {
        return reply.status(404).send({ error: 'Video not found' })
      }
      return video
    }
  )
}
