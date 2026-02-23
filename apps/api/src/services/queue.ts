import { createTranscodeQueue, createThumbnailQueue } from '@media/queue'

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'

export const transcodeQueue = createTranscodeQueue(redisUrl)
export const thumbnailQueue = createThumbnailQueue(redisUrl)

export async function addTranscodeJob(data: any) {
  return transcodeQueue.add('transcode', data)
}

export async function addThumbnailJob(data: any) {
  return thumbnailQueue.add('thumbnail', data)
}
