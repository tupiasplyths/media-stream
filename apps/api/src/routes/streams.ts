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

async function fetchLiveStatus(): Promise<Set<string>> {
  const address = process.env.MTX_API_ADDRESS || 'localhost:9997'
  const url = `http://${address}/v3/paths/list`
  const headers: Record<string, string> = {}
  if (process.env.MTX_API_USER && process.env.MTX_API_PASS) {
    const creds = Buffer.from(`${process.env.MTX_API_USER}:${process.env.MTX_API_PASS}`).toString('base64')
    headers['Authorization'] = `Basic ${creds}`
  }
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 2000)
    try {
      const res = await fetch(url, { headers, signal: controller.signal })
      if (!res.ok) {
        throw new Error(`MTX API status ${res.status}`)
      }
      const data: any = await res.json()
      const items: any[] = data.items || data.paths || []
      // items[].name equals streamKey
      const liveKeys = new Set<string>()
      for (const item of items) {
        if (item.name) liveKeys.add(item.name)
        else if (item.id) liveKeys.add(item.id)
      }
      return liveKeys
    } finally {
      clearTimeout(timeout)
    }
  } catch (err) {
    // log warn — never fail the request
    console.warn('MediaMTX unreachable', err)
    return new Set()
  }
}

function enrichStreams(streams: any[], liveKeys: Set<string>) {
  return streams.map((s) => {
    // MediaMTX path names mirror the RTMP publish path, e.g. "live/<streamKey>"
    const live = liveKeys.has(s.streamKey) || liveKeys.has(`live/${s.streamKey}`)
    return {
      ...s,
      live,
      status: live ? 'live' : 'offline',
    }
  })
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
        playbackUrl: `http://${hlsHost}/live/${streamKey}/index.m3u8`,
      },
    })

    return reply.status(201).send(stream)
  })

  fastify.get('/streams', async () => {
    const streams = await prisma.stream.findMany({
      orderBy: { createdAt: 'desc' },
    })
    try {
      const liveKeys = await fetchLiveStatus()
      return enrichStreams(streams, liveKeys)
    } catch {
      return enrichStreams(streams, new Set())
    }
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
      try {
        const liveKeys = await fetchLiveStatus()
        const live = liveKeys.has(stream.streamKey) || liveKeys.has(`live/${stream.streamKey}`)
        return {
          ...stream,
          live,
          status: live ? 'live' : 'offline',
        }
      } catch {
        return { ...stream, live: false, status: 'offline' }
      }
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
