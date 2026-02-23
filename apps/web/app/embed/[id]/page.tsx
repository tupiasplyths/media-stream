'use client'

import VideoPlayer from '../../../components/VideoPlayer'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

interface EmbedPageProps {
  params: { id: string }
  searchParams: { autoplay?: string }
}

export default function EmbedPage({ params, searchParams }: EmbedPageProps) {
  const manifestUrl = `${API_URL}/api/embed/${params.id}/manifest`

  return (
    <VideoPlayer src={manifestUrl} autoplay={searchParams.autoplay === 'true'} />
  )
}
