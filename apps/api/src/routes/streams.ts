import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import prisma from '../db'
import { v4 as uuidv4 } from 'uuid'

const createStreamSchema = z.object({
  title: z.string(),
})

const generateStreamKey = () => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let key = ''
  for (let i = 0; i < 16; i++) {
    key += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return key
}

export async function streamRoutes(fastify: FastifyInstance) {
  fastify.post('/streams', async (request: FastifyRequest, reply: FastifyReply) => {
    const data = createStreamSchema.parse(request.body)
    const streamKey = generateStreamKey()
    const rtmpHost = process.env.RTMP_HOST || 'localhost:1935'
    const hlsHost = process.env.HLS_HOST || 'localhost:8888'

    const stream = await prisma.stream.create({
      data: {
        title: data.title,
        streamKey,
        status: 'offline',
        ingestUrl: `rtmp://${rtmpHost}/live/${streamKey}`,
        playbackUrl: `http://${hlsHost}/stream/${streamKey}/index.m3u8`,
      },
    })

    return reply.status(201).send(stream)
  })

  fastify.get('/streams', async () => {
    return prisma.stream.findMany({
      orderBy: { createdAt: 'desc' },
    })
  })

  fastify.get<{ Params: { id: string } }>(
    '/streams/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const stream = await prisma.stream.findUnique({
        where: { id: request.params.id },
      })
      if (!stream) {
        return reply.status(404).send({ error: 'Stream not found' })
      }
      return stream
    }
  )

  fastify.delete<{ Params: { id: string } }>(
    '/streams/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const stream = await prisma.stream.findUnique({
        where: { id: request.params.id },
      })
      if (!stream) {
        return reply.status(404).send({ error: 'Stream not found' })
      }

      await prisma.stream.update({
        where: { id: request.params.id },
        data: {
          status: 'offline',
          endedAt: new Date(),
        },
      })

      return { success: true }
    }
  )
}
