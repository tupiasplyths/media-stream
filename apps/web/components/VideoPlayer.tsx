'use client'

import { useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'

interface VideoPlayerProps {
  src: string
  poster?: string
  autoplay?: boolean
  autoPlay?: boolean
  muted?: boolean
  controls?: boolean
}

export default function VideoPlayer({ src, poster, autoplay, autoPlay, muted, controls = true }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [networkRetryDone, setNetworkRetryDone] = useState(false)

  const shouldAutoplay = autoPlay ?? autoplay ?? false

  const reload = () => {
    setError(null)
    setNetworkRetryDone(false)
    // re-trigger effect by changing src via state? simpler: reload page's hls loading
    // We force re-mount by updating a key via window location reload fallback
    // Instead, we will manually re-init hls if videoRef exists
    if (!videoRef.current) return
    const video = videoRef.current
    // reset src and re-init
    video.removeAttribute('src')
    video.load()
    initHls()
  }

  const initHls = () => {
    if (!videoRef.current || typeof window === 'undefined') return

    // clean previous
    if (hlsRef.current) {
      hlsRef.current.destroy()
      hlsRef.current = null
    }
    setError(null)

    if (Hls.isSupported()) {
      const hls = new Hls()
      hlsRef.current = hls
      hls.loadSource(src)
      hls.attachMedia(videoRef.current)

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        // MEDIA_ERROR -> recover
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          try {
            hls.recoverMediaError()
            return
          } catch {
            // fall through
          }
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (!networkRetryDone) {
            setNetworkRetryDone(true)
            try {
              hls.startLoad()
              return
            } catch {}
          }
        }
        // otherwise destroy and show error
        hls.destroy()
        hlsRef.current = null
        setError(data.details || 'Playback error')
      })

      if (shouldAutoplay) {
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          videoRef.current?.play().catch(() => {})
        })
      }

      return () => {
        hls.destroy()
      }
    } else if (videoRef.current.canPlayType('application/vnd.apple.mpegurl')) {
      videoRef.current.src = src
      if (shouldAutoplay) {
        videoRef.current.play().catch(() => {})
      }
    } else {
      setError('HLS not supported in this browser')
    }
  }

  useEffect(() => {
    initHls()
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy()
        hlsRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, shouldAutoplay])

  return (
    <div className="video-container">
      <video ref={videoRef} controls={controls} muted={muted} className="w-full" poster={poster} playsInline />
      {error && (
        <div className="player-error-overlay">
          <p>Playback error: {error}</p>
          <button onClick={reload} className="btn btn-primary">
            Reload
          </button>
        </div>
      )}
    </div>
  )
}
