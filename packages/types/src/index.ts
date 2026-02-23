export const JOB_TRANSCODE = 'transcode'
export const JOB_THUMBNAIL = 'thumbnail'

export interface TranscodeJob {
  videoId: string
  sourcePath: string
  qualities: ('480p' | '720p' | '1080p')[]
}

export interface ThumbnailJob {
  videoId: string
  sourcePath: string
  timestamps: number[]
}

export interface VideoStatus {
  id: string
  title: string
  status: 'pending' | 'processing' | 'ready' | 'failed'
  progress?: number
  manifestUrl?: string
}

export interface UploadSessionStatus {
  sessionId: string
  totalChunks: number
  receivedChunks: number[]
  status: 'pending' | 'complete' | 'expired'
}
