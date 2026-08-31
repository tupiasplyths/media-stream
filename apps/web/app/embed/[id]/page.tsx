'use client'

import { useEffect, useState } from 'react'
import VideoPlayer from '../../../components/VideoPlayer'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

interface EmbedConfig {
  id: string
  title: string
  status: string
  manifestUrl: string | null
  thumbnails: Record<string, string>
  duration: number | null
}

export default function EmbedPage({ params, searchParams }: { params: { id: string }; searchParams: { autoplay?: string } }) {
  const [config, setConfig] = useState<EmbedConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const fetchConfig = async () => {
      try {
        const res = await fetch(`${API_URL}/api/embed/${params.id}/config`)
        if (res.status === 404) {
          setError('Video not found')
          return
        }
        if (!res.ok) {
          const t = await res.text().catch(() => '')
          throw new Error(t || `Failed to load embed (${res.status})`)
        }
        const data = await res.json()
        setConfig(data)
        if (!data.manifestUrl) {
          if (data.status === 'failed') setError('Video processing failed')
          else if (data.status !== 'ready') setError(`Video not ready (${data.status})`)
        }
      } catch (err: any) {
        setError(err?.message || 'Network error')
      } finally {
        setLoading(false)
      }
    }
    fetchConfig()
  }, [params.id])

  if (loading) {
    return <div className="embed-page embed-loading"><p>Loading...</p></div>
  }

  if (error) {
    return <div className="embed-page embed-error"><div className="error-banner"><p>{error}</p></div></div>
  }

  if (!config || !config.manifestUrl) {
    return <div className="embed-page embed-error"><div className="error-banner"><p>Video unavailable</p></div></div>
  }

  return (
    <div className="embed-page">
      <VideoPlayer src={config.manifestUrl} autoPlay={searchParams.autoplay === 'true'} muted controls />
    </div>
  )
}
