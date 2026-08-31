import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import prisma from '../db'

function getBaseUrl(): string {
  return process.env.API_PUBLIC_URL || 'http://localhost:3001'
}

export async function embedRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: { id: string } }>(
    '/embed/:id/config',
    async (request, reply) => {
      const { id } = request.params
      const video = await prisma.video.findUnique({ where: { id } })
      if (!video) {
        return reply.status(404).send({ error: 'Video not found' })
      }

      const base = getBaseUrl()
      let manifestUrl: string | null = null
      if (video.manifestUrl) {
        manifestUrl = `${base}/api/videos/${id}/manifest`
      }

      const thumbnails: Record<string, string> = {}
      if (video.thumbnails && typeof video.thumbnails === 'object' && !Array.isArray(video.thumbnails)) {
        const map = video.thumbnails as Record<string, string>
        for (const [key, val] of Object.entries(map)) {
          // val is relative path like videos/<id>/thumbnails/thumb_5.jpg
          // convert to absolute: extract basename
          const basename = (val as string).split('/').pop() || val
          thumbnails[key] = `${base}/api/videos/${id}/thumbnails/${basename}`
        }
      }

      return {
        id: video.id,
        title: video.title,
        status: video.status,
        manifestUrl,
        thumbnails,
        duration: video.duration ?? null,
      }
    }
  )
}
