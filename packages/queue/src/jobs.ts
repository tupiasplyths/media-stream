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

// For testing / graceful shutdown, allow resetting singleton
export function _resetRedisConnection() {
  redisSingleton = null
}

export async function addTranscodeJob(data: TranscodeJob & { attempts?: number }): Promise<number> {
  const redis = createRedisConnection()
  const payload = JSON.stringify({ ...data, attempts: data.attempts ?? 0 })
  const result = await redis.lpush('transcode', payload)
  return result
}
