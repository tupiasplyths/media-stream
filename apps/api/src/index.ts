import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import { videoRoutes } from './routes/videos'
import { uploadRoutes } from './routes/uploads'
import { streamRoutes } from './routes/streams'
import { ensureBucket } from './services/storage'

const fastify = Fastify({
  logger: true,
})

const PORT = parseInt(process.env.API_PORT || '3001')

async function start() {
  await fastify.register(cors, { origin: true })
  await fastify.register(multipart)

  await ensureBucket()

  await fastify.register(videoRoutes, { prefix: '/api' })
  await fastify.register(uploadRoutes, { prefix: '/api' })
  await fastify.register(streamRoutes, { prefix: '/api' })

  fastify.get('/health', async () => ({ status: 'ok' }))

  await fastify.listen({ port: PORT, host: '0.0.0.0' })
  console.log(`API server running on port ${PORT}`)
}

start().catch((err) => {
  console.error(err)
  process.exit(1)
})
