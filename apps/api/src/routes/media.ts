import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import prisma from '../db'
import { downloadFile, getObjectStream, statObject } from '../services/storage'

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const QUALITY_REGEX = /^\d+p$/
const FILE_REGEX = /^[\w.-]+$/

function getBaseUrl(): string {
  return process.env.API_PUBLIC_URL || 'http://localhost:3001'
}

// Rewrites every segment reference in a variant playlist to an absolute URL
// served by the API.
function rewriteVariantPlaylist(content: string, id: string, quality: string): string {
  const base = getBaseUrl()
  const lines = content.split('\n')
  return lines
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) return line
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return line
      return `${base}/api/videos/${id}/hls/${quality}/${trimmed}`
    })
    .join('\n')
}

async function sendRewrittenVariantPlaylist(reply: FastifyReply, id: string, quality: string) {
  const objectPath = `videos/${id}/hls/${quality}/playlist.m3u8`
  try {
    const buffer = await downloadFile(objectPath)
    reply.header('Content-Type', 'application/vnd.apple.mpegurl')
    reply.header('Cache-Control', 'no-cache')
    return reply.send(rewriteVariantPlaylist(buffer.toString('utf-8'), id, quality))
  } catch {
    return reply.status(404).send({ error: 'Not found' })
  }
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
        const buffer = await downloadFile(objectPath)
        const base = getBaseUrl()
        // rewrite every variant reference <q>/playlist.m3u8 -> absolute URL
        const content = buffer
          .toString('utf-8')
          .replace(/(\d+p\/playlist\.m3u8)/g, `${base}/api/videos/${id}/hls/$1`)
        reply.header('Content-Type', 'application/vnd.apple.mpegurl')
        reply.header('Cache-Control', 'no-cache')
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
      return sendRewrittenVariantPlaylist(reply, id, quality)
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
      if (file === 'playlist.m3u8') {
        return sendRewrittenVariantPlaylist(reply, id, quality)
      }

      const objectPath = `videos/${id}/hls/${quality}/${file}`
      try {
        // stat first: getObject surfaces not-found on the stream, not as a
        // rejected promise, so we couldn't map it to a 404 otherwise
        await statObject(objectPath)
      } catch {
        return reply.status(404).send({ error: 'Not found' })
      }
      try {
        const stream = await getObjectStream(objectPath)
        const contentType = file.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream'
        reply.header('Content-Type', contentType)
        // segments are immutable VOD content
        reply.header('Cache-Control', 'public, max-age=31536000, immutable')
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
        reply.header('Cache-Control', 'public, max-age=31536000, immutable')
        return reply.send(stream)
      } catch {
        return reply.status(404).send({ error: 'Not found' })
      }
    }
  )
}
