'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

interface Video {
  id: string
  title: string
  description?: string
  status: 'pending' | 'processing' | 'ready' | 'failed' | string
  manifestUrl?: string | null
  thumbnails?: Record<string, string>
  createdAt: string
  renditions?: any[]
}

function badgeClass(status: string) {
  if (status === 'ready') return 'badge badge-ready'
  if (status === 'processing') return 'badge badge-processing'
  if (status === 'failed') return 'badge badge-failed'
  return 'badge badge-pending'
}

function thumbnailFor(video: Video): string | null {
  if (!video.thumbnails) return null
  // prefer '5' then first available
  if (video.thumbnails['5']) return video.thumbnails['5']
  const keys = Object.keys(video.thumbnails)
  if (keys.length > 0) return video.thumbnails[keys[0]]
  return null
}

export default function VideosPage() {
  const [videos, setVideos] = useState<Video[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchVideos = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`${API_URL}/api/videos`)
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(text || `Failed to load videos (${res.status})`)
      }
      const data = await res.json()
      setVideos(Array.isArray(data) ? data : [])
    } catch (err: any) {
      setError(err?.message || 'Network error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchVideos()
  }, [])

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this video?')) return
    try {
      const res = await fetch(`${API_URL}/api/videos/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const t = await res.text().catch(() => '')
        throw new Error(t || `Delete failed (${res.status})`)
      }
      setVideos((prev) => prev.filter((v) => v.id !== id))
    } catch (err: any) {
      alert(err?.message || 'Delete failed')
    }
  }

  if (loading) return <div className="container"><p>Loading videos...</p></div>

  if (error) {
    return (
      <div className="container">
        <Link href="/" className="btn btn-secondary">Back</Link>
        <h1>Videos</h1>
        <div className="error-banner">
          <p>{error}</p>
          <button onClick={fetchVideos} className="btn btn-primary" style={{ marginTop: '0.5rem' }}>Retry</button>
        </div>
      </div>
    )
  }

  return (
    <div className="container">
      <Link href="/" className="btn btn-secondary">Back</Link>
      <h1>Videos</h1>
      {videos.length === 0 ? (
        <p>No videos uploaded yet</p>
      ) : (
        <div className="video-list">
          {videos.map((video) => {
            const thumb = thumbnailFor(video)
            return (
              <div key={video.id} className="video-card">
                <Link href={`/videos/${video.id}`} className="video-card-link">
                  {thumb ? (
                    <img src={thumb} alt={video.title} className="thumbnail" />
                  ) : (
                    <div className="thumbnail thumbnail-fallback">No thumbnail</div>
                  )}
                  <div className="video-info">
                    <h3>{video.title}</h3>
                    <span className={badgeClass(video.status)}>{video.status}</span>
                    {video.description && <p>{video.description}</p>}
                    <p className="meta">{new Date(video.createdAt).toLocaleString()}</p>
                  </div>
                </Link>
                <button onClick={() => handleDelete(video.id)} className="btn btn-danger btn-sm" style={{ marginTop: '0.5rem' }}>
                  Delete
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
