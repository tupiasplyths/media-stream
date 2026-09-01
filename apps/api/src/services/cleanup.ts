import prisma from '../db'
import { deletePrefix } from './storage'

// Sessions expire after 24h, but until now nothing removed the chunk objects
// an abandoned upload left behind in temp/ — they accumulated forever. Runs
// hourly from index.ts. Completed sessions are kept as history; only
// never-completed ones are reaped, and only after an extra hour past expiry
// so we never race a /complete that is still assembling.
export async function sweepExpiredUploadSessions(): Promise<number> {
  const graceCutoff = new Date(Date.now() - 60 * 60 * 1000)
  const expired = await prisma.uploadSession.findMany({
    where: { expiresAt: { lt: graceCutoff }, status: { not: 'complete' } },
    select: { id: true, videoId: true },
    take: 100,
  })
  if (expired.length === 0) return 0

  let swept = 0
  for (const session of expired) {
    try {
      await deletePrefix(`temp/${session.id}`)
      await prisma.uploadSession.delete({ where: { id: session.id } })
      // a session that expired without completing means its video will never
      // be processed — don't leave the video pending forever
      await prisma.video.updateMany({
        where: { id: session.videoId, status: 'pending' },
        data: { status: 'failed' },
      })
      swept++
    } catch (err) {
      // keep the session row so the next sweep retries the cleanup
      console.warn(`Failed to sweep expired upload session ${session.id}`, err)
    }
  }
  return swept
}
