'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

interface Video {
  id: string
  title: string
  description?: string
  status: string
  thumbnails?: any
  createdAt: string
}

export default function VideosPage() {
  const [videos, setVideos] = useState<Video[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch(`${API_URL}/api/videos`)
      .then((res) => res.json())
      .then((data) => {
        setVideos(data)
        setLoading(false)
      })
      .catch((err) => {
        console.error(err)
        setLoading(false)
      })
  }, [])

  if (loading) return <div>Loading...</div>

  return (
    <div>
      <Link href="/">Back</Link>
      <h1>Videos</h1>
      {videos.length === 0 ? (
        <p>No videos uploaded yet</p>
      ) : (
        <div className="video-list">
          {videos.map((video) => (
            <Link key={video.id} href={`/videos/${video.id}`} className="video-card">
              {video.thumbnails?.['5'] && (
                <img src={video.thumbnails['5']} alt={video.title} className="thumbnail" />
              )}
              <div className="video-info">
                <h3>{video.title}</h3>
                <p>Status: {video.status}</p>
                {video.description && <p>{video.description}</p>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
