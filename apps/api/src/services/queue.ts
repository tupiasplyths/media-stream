import { createRedisConnection, addTranscodeJob as queueAddTranscodeJob } from '@media/queue'
import type { TranscodeJob } from '@media/types'

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'

function getRedis() {
  return createRedisConnection(redisUrl)
}

export async function addTranscodeJob(data: TranscodeJob & { attempts?: number }): Promise<number> {
  return queueAddTranscodeJob(data)
}

export async function closeQueue(): Promise<void> {
  const redis = getRedis()
  try {
    await redis.quit()
  } catch {
    // ignore if already closed
  }
}

// Re-export for health check usage
export function getQueueRedis(): any {
  return getRedis()
}
