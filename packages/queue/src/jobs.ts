import { Queue, Worker, Job } from 'bullmq'
import { JOB_TRANSCODE, JOB_THUMBNAIL, TranscodeJob, ThumbnailJob } from '@media/types'

export { Queue, Worker, Job }
export { JOB_TRANSCODE, JOB_THUMBNAIL }
export type { TranscodeJob, ThumbnailJob }

export function createTranscodeQueue(redisUrl: string) {
  return new Queue(JOB_TRANSCODE, { connection: { url: redisUrl } })
}

export function createThumbnailQueue(redisUrl: string) {
  return new Queue(JOB_THUMBNAIL, { connection: { url: redisUrl } })
}
