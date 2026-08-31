import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import prisma from '../db'
import { downloadFile, getObjectStream, statObject } from '../services/storage'

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const QUALITY_REGEX = /^\d+p$/
const FILE_REGEX = /^[\w.-]+$/

function getBaseUrl(): string {
  return process.env.API_PUBLIC_URL || 'http://localhost:3001'
}

export async function mediaRoutes(fastify: FastifyInstance) {
  // GET /videos/:id/manifest
  fastify.get<{ Params: { id: string } }>(
    '/videos/:id/manifest',
    async (request, reply) => {
      const { id } = request.params
      if (!UUID_REGEX.test(id)) {
        return reply.status(400).send({ error: 'Invalid id' })
      }
      const video = await prisma.video.findUnique({ where: { id } })
      if (!video || video.status !== 'ready') {
        return reply.status(404).send({ error: 'Video not found' })
      }
      const objectPath = `videos/${id}/hls/master.m3u8`
      try {
        await statObject(objectPath)
      } catch {
        return reply.status(404).send({ error: 'Manifest not found' })
      }
      try {
        const buffer = await downloadFile(objectPath)
        let content = buffer.toString('utf-8')
        const base = getBaseUrl()
        // rewrite every variant reference <q>/playlist.m3u8 -> absolute URL
        // match lines like "720p/playlist.m3u8" or with prefix
        content = content.replace(/(\d+p\/playlist\.m3u8)/g, `${base}/api/videos/${id}/hls/$1`)
        // Alternative more strict: ensure we prefix correctly even if original already has path
        // The spec says rewrite every variant reference <q>/playlist.m3u8 → absolute
        // We already did.
        reply.header('Content-Type', 'application/vnd.apple.mpegurl')
        return reply.send(content)
      } catch (e) {
        return reply.status(404).send({ error: 'Manifest not found' })
      }
    }
  )

  // GET /videos/:id/hls/:quality/playlist.m3u8 (rewritten variant playlist)
  fastify.get<{ Params: { id: string; quality: string } }>(
    '/videos/:id/hls/:quality/playlist.m3u8',
    async (request, reply) => {
      const { id, quality } = request.params
      if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: 'Invalid id' })
      if (!QUALITY_REGEX.test(quality)) return reply.status(400).send({ error: 'Invalid quality' })
      const objectPath = `videos/${id}/hls/${quality}/playlist.m3u8`
      try {
        await statObject(objectPath)
      } catch {
        return reply.status(404).send({ error: 'Not found' })
      }
      try {
        const buffer = await downloadFile(objectPath)
        let content = buffer.toString('utf-8')
        const base = getBaseUrl()
        // rewrite each non-comment line (segment refs) to absolute URL
        const lines = content.split('\n')
        const rewritten = lines.map((line) => {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('#')) return line
          // segment reference - rewrite to absolute
          // avoid double prefix if already absolute
          if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return line
          // file name like segment_000.ts or similar
          return `${base}/api/videos/${id}/hls/${quality}/${trimmed}`
        })
        content = rewritten.join('\n')
        reply.header('Content-Type', 'application/vnd.apple.mpegurl')
        return reply.send(content)
      } catch {
        return reply.status(404).send({ error: 'Not found' })
      }
    }
  )

  // GET /videos/:id/hls/:quality/:file (generic)
  fastify.get<{ Params: { id: string; quality: string; file: string } }>(
    '/videos/:id/hls/:quality/:file',
    async (request, reply) => {
      const { id, quality, file } = request.params
      if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: 'Invalid id' })
      if (!QUALITY_REGEX.test(quality)) return reply.status(400).send({ error: 'Invalid quality' })
      if (!FILE_REGEX.test(file)) return reply.status(400).send({ error: 'Invalid file' })
      // If file is playlist.m3u8, handle rewrite as above for consistency
      if (file === 'playlist.m3u8') {
        const objectPath = `videos/${id}/hls/${quality}/playlist.m3u8`
        try {
          await statObject(objectPath)
        } catch {
          return reply.status(404).send({ error: 'Not found' })
        }
        try {
          const buffer = await downloadFile(objectPath)
          let content = buffer.toString('utf-8')
          const base = getBaseUrl()
          const lines = content.split('\n')
          const rewritten = lines.map((line) => {
            const trimmed = line.trim()
            if (!trimmed || trimmed.startsWith('#')) return line
            if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return line
            return `${base}/api/videos/${id}/hls/${quality}/${trimmed}`
          })
          content = rewritten.join('\n')
          reply.header('Content-Type', 'application/vnd.apple.mpegurl')
          return reply.send(content)
        } catch {
          return reply.status(404).send({ error: 'Not found' })
        }
      }

      const objectPath = `videos/${id}/hls/${quality}/${file}`
      try {
        await statObject(objectPath)
      } catch {
        return reply.status(404).send({ error: 'Not found' })
      }
      try {
        const stream = await getObjectStream(objectPath)
        const contentType = file.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream'
        reply.header('Content-Type', contentType)
        return reply.send(stream)
      } catch {
        return reply.status(404).send({ error: 'Not found' })
      }
    }
  )

  // GET /videos/:id/thumbnails/:name
  fastify.get<{ Params: { id: string; name: string } }>(
    '/videos/:id/thumbnails/:name',
    async (request, reply) => {
      const { id, name } = request.params
      if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: 'Invalid id' })
      if (!FILE_REGEX.test(name)) return reply.status(400).send({ error: 'Invalid name' })
      const objectPath = `videos/${id}/thumbnails/${name}`
      try {
        await statObject(objectPath)
      } catch {
        return reply.status(404).send({ error: 'Not found' })
      }
      try {
        const stream = await getObjectStream(objectPath)
        reply.header('Content-Type', 'image/jpeg')
        return reply.send(stream)
      } catch {
        return reply.status(404).send({ error: 'Not found' })
      }
    }
  )
}
