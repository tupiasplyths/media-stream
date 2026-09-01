import Redis from 'ioredis'
import type { TranscodeJob, ThumbnailJob } from '@media/types'
import { JOB_TRANSCODE, JOB_THUMBNAIL } from '@media/types'

export type { TranscodeJob, ThumbnailJob }
export { JOB_TRANSCODE, JOB_THUMBNAIL }

let redisSingleton: Redis | null = null

export function createRedisConnection(url?: string): Redis {
  if (redisSingleton) return redisSingleton
  const redisUrl = url || process.env.REDIS_URL || 'redis://localhost:6379'
  redisSingleton = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: false,
  })
  return redisSingleton
}

// For testing: drop the singleton without waiting for a clean quit
export function _resetRedisConnection() {
  if (redisSingleton) {
    redisSingleton.disconnect()
    redisSingleton = null
  }
}

// Graceful shutdown: quit the shared connection (if one was created) and
// reset the singleton so a later createRedisConnection gets a live socket.
export async function closeRedisConnection(): Promise<void> {
  const redis = redisSingleton
  redisSingleton = null
  if (!redis) return
  try {
    await redis.quit()
  } catch {
    redis.disconnect()
  }
}

export async function addTranscodeJob(data: TranscodeJob & { attempts?: number }): Promise<number> {
  const redis = createRedisConnection()
  const payload = JSON.stringify({ ...data, attempts: data.attempts ?? 0 })
  const result = await redis.lpush('transcode', payload)
  return result
}
