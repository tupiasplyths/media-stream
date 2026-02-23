'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import VideoPlayer from '../../../components/VideoPlayer'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

interface Video {
  id: string
  title: string
  description?: string
  status: string
  manifestUrl?: string
  thumbnails?: any
  createdAt: string
}

export default function VideoPage({ params }: { params: { id: string } }) {
  const [video, setVideo] = useState<Video | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch(`${API_URL}/api/videos/${params.id}`)
      .then((res) => res.json())
      .then((data) => {
        setVideo(data)
        setLoading(false)
      })
      .catch((err) => {
        console.error(err)
        setLoading(false)
      })
  }, [params.id])

  if (loading) return <div>Loading...</div>
  if (!video) return <div>Video not found</div>

  const poster = video.thumbnails?.['5'] || ''

  return (
    <div>
      <Link href="/">Back</Link>
      <h1>{video.title}</h1>
      {video.description && <p>{video.description}</p>}
      {video.status === 'ready' && video.manifestUrl ? (
        <VideoPlayer src={video.manifestUrl} poster={poster} />
      ) : (
        <p>Status: {video.status}</p>
      )}
    </div>
  )
}
