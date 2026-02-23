'use client'

import { useEffect, useRef } from 'react'
import Hls from 'hls.js'

interface VideoPlayerProps {
  src: string
  poster?: string
  autoplay?: boolean
}

export default function VideoPlayer({ src, poster, autoplay = false }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (!videoRef.current || typeof window === 'undefined') return

    if (Hls.isSupported()) {
      const hls = new Hls()
      hls.loadSource(src)
      hls.attachMedia(videoRef.current)
      if (autoplay) {
        videoRef.current.play().catch(() => {})
      }
      return () => hls.destroy()
    } else if (videoRef.current.canPlayType('application/vnd.apple.mpegurl')) {
      videoRef.current.src = src
      if (autoplay) {
        videoRef.current.play().catch(() => {})
      }
    }
  }, [src, autoplay])

  return (
    <div className="video-container">
      <video
        ref={videoRef}
        controls
        className="w-full"
        poster={poster}
      />
    </div>
  )
}
