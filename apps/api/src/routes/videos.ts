import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import prisma from '../db'
import { deletePrefix } from '../services/storage'

const createVideoSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
})

function getBaseUrl(): string {
  return process.env.API_PUBLIC_URL || 'http://localhost:3001'
}

function toPublicVideo(video: any, _baseUrl?: string) {
  const base = _baseUrl || getBaseUrl()
  const id = video.id
  let manifestUrl: string | null = null
  if (video.manifestUrl) {
    manifestUrl = `${base}/api/videos/${id}/manifest`
  }
  let thumbnails: Record<string, string> | null = null
  if (video.thumbnails && typeof video.thumbnails === 'object' && !Array.isArray(video.thumbnails)) {
    thumbnails = {}
    for (const [key, val] of Object.entries(video.thumbnails as Record<string, string>)) {
      const basename = (val as string).split('/').pop() || val
      thumbnails[key] = `${base}/api/videos/${id}/thumbnails/${basename}`
    }
  }
  return {
    ...video,
    manifestUrl,
    thumbnails,
  }
}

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
    const videos = await prisma.video.findMany({
      orderBy: { createdAt: 'desc' },
      include: { renditions: true },
    })
    const base = getBaseUrl()
    return videos.map((v) => toPublicVideo(v, base))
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
      return toPublicVideo(video)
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
        // Storage first: if the DB delete then fails, the row points at
        // missing objects (visible but broken). The reverse order would strand
        // objects with no row left to reference them for cleanup.
        await deletePrefix(`videos/${request.params.id}`)

        await prisma.$transaction([
          prisma.rendition.deleteMany({ where: { videoId: request.params.id } }),
          prisma.video.delete({ where: { id: request.params.id } }),
        ])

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
      const base = getBaseUrl()
      let manifestUrl: string | null = null
      if (video.manifestUrl) {
        manifestUrl = `${base}/api/videos/${video.id}/manifest`
      }
      return { ...video, manifestUrl }
    }
  )
}

export { toPublicVideo }
