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
  // Ref, not state: the hls.js error handler captures whatever was rendered
  // when initHls ran, so a state flag would always read stale in there.
  const networkRetryDoneRef = useRef(false)
  const [error, setError] = useState<string | null>(null)

  const shouldAutoplay = autoPlay ?? autoplay ?? false

  // React's muted prop is unreliable on <video>; set the property directly
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted ?? false
  }, [muted])

  const reload = () => {
    setError(null)
    networkRetryDoneRef.current = false
    if (!videoRef.current) return
    const video = videoRef.current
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
    networkRetryDoneRef.current = false
    setError(null)

    const video = videoRef.current

    if (Hls.isSupported()) {
      const hls = new Hls()
      hlsRef.current = hls
      hls.loadSource(src)
      hls.attachMedia(video)

      hls.on(Hls.Events.ERROR, (_event, data) => {
        // A 4xx on the manifest means the stream/VOD is definitively gone —
        // fail fast instead of waiting out hls.js's internal retry ladder.
        const status = (data as any).response?.code as number | undefined
        if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR && status && status >= 400 && status < 500) {
          hls.destroy()
          hlsRef.current = null
          setError('Stream unavailable')
          return
        }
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
        // NETWORK_ERROR -> retry loading exactly once
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !networkRetryDoneRef.current) {
          networkRetryDoneRef.current = true
          try {
            hls.startLoad()
            return
          } catch {}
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
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src
      video.onerror = () => setError('Playback error')
      if (shouldAutoplay) {
        video.play().catch(() => {})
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
      if (videoRef.current) {
        videoRef.current.onerror = null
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
