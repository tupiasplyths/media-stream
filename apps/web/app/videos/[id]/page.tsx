'use client'

import { useEffect, useState, useRef } from 'react'
import Link from 'next/link'
import VideoPlayer from '../../../components/VideoPlayer'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

interface Video {
  id: string
  title: string
  description?: string
  status: string
  manifestUrl?: string | null
  thumbnails?: Record<string, string>
  createdAt: string
  renditions?: any[]
}

interface StatusRes {
  id: string
  title: string
  status: string
  manifestUrl?: string | null
}

export default function VideoPage({ params }: { params: { id: string } }) {
  const [video, setVideo] = useState<Video | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState(false)
  const intervalRef = useRef<NodeJS.Timeout | null>(null)

  const fetchVideo = async () => {
    try {
      const res = await fetch(`${API_URL}/api/videos/${params.id}`)
      if (res.status === 404) {
        setNotFound(true)
        setError('Video not found')
        return
      }
      if (!res.ok) {
        const t = await res.text().catch(() => '')
        throw new Error(t || `Failed to load video (${res.status})`)
      }
      const data = await res.json()
      setVideo(data)
      setError(null)
      setNotFound(false)
    } catch (err: any) {
      setError(err?.message || 'Network error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchVideo()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id])

  // Poll status while pending/processing
  useEffect(() => {
    if (!video) return
    const status = video.status
    if (status !== 'pending' && status !== 'processing') {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
      return
    }

    // compare against the last poll result (not the frozen `video` closure),
    // otherwise a changed manifest re-triggers setVideo on every tick
    let lastSeen = { status: video.status, manifestUrl: video.manifestUrl }

    const poll = async () => {
      try {
        const res = await fetch(`${API_URL}/api/videos/${params.id}/status`)
        if (!res.ok) return
        const data: StatusRes = await res.json()
        if (data.status !== lastSeen.status || data.manifestUrl !== lastSeen.manifestUrl) {
          lastSeen = { status: data.status, manifestUrl: data.manifestUrl }
          setVideo((prev) => (prev ? { ...prev, status: data.status, manifestUrl: data.manifestUrl ?? prev.manifestUrl, title: data.title ?? prev.title } : prev))
          // if ready, fetch full video to get thumbnails/renditions
          if (data.status === 'ready') {
            fetchVideo()
          }
        }
      } catch {}
    }

    intervalRef.current = setInterval(poll, 3000)
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video?.status, params.id])

  if (loading) return <div className="container"><p>Loading...</p></div>
  if (notFound) {
    return (
      <div className="container">
        <Link href="/videos" className="btn btn-secondary">Back to videos</Link>
        <div className="error-banner" style={{ marginTop: '1rem' }}><p>Video not found (404)</p></div>
      </div>
    )
  }
  if (error && !video) {
    return (
      <div className="container">
        <Link href="/videos" className="btn btn-secondary">Back to videos</Link>
        <div className="error-banner" style={{ marginTop: '1rem' }}>
          <p>{error}</p>
          <button onClick={() => { setLoading(true); setError(null); fetchVideo() }} className="btn btn-primary" style={{ marginTop: '0.5rem' }}>Retry</button>
        </div>
      </div>
    )
  }
  if (!video) return <div className="container"><p>Video not found</p></div>

  const poster = video.thumbnails?.['5'] || (video.thumbnails ? Object.values(video.thumbnails)[0] : '') || ''
  const isProcessing = video.status === 'pending' || video.status === 'processing'

  return (
    <div className="container">
      <Link href="/videos" className="btn btn-secondary">Back</Link>
      <h1>{video.title}</h1>
      {video.description && <p>{video.description}</p>}

      {isProcessing && (
        <div className="processing-indicator">
          <div className="spinner" aria-label="loading" />
          <span className={`badge ${video.status === 'pending' ? 'badge-pending' : 'badge-processing'}`}>Processing… ({video.status})</span>
        </div>
      )}

      {video.status === 'failed' && (
        <div className="error-banner"><p>Processing failed</p></div>
      )}

      {video.status === 'ready' && video.manifestUrl ? (
        <VideoPlayer src={video.manifestUrl} poster={poster} />
      ) : isProcessing ? (
        <p>Status: {video.status} — video will appear when ready.</p>
      ) : video.status === 'ready' ? (
        <p>Ready but manifest unavailable</p>
      ) : null}

      {video.renditions && video.renditions.length > 0 && (
        <div className="renditions">
          <h3>Renditions</h3>
          <ul>
            {video.renditions.map((r: any, idx: number) => (
              <li key={r.filePath ?? idx}>{typeof r === 'string' ? r : r.quality || r.name || JSON.stringify(r)}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="meta">Created: {new Date(video.createdAt).toLocaleString()}</p>
    </div>
  )
}
