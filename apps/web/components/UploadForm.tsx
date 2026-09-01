'use client'

import { useState, useRef, useEffect } from 'react'
import Link from 'next/link'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

const CHUNK_RETRIES = 3

type UploadState = 'idle' | 'uploading' | 'finalizing' | 'done' | 'error'

interface InitResponse {
  sessionId: string
  videoId: string
  chunkSize: number
  totalChunks: number
}

interface StatusResponse {
  sessionId: string
  totalChunks: number
  receivedChunks: number[]
  status: string
}

function storageKey(file: File) {
  return `upload-session:${file.name}:${file.size}`
}

function getStoredSession(file: File): { sessionId: string; videoId: string; chunkSize?: number; totalChunks?: number } | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(storageKey(file))
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function setStoredSession(file: File, data: { sessionId: string; videoId: string; chunkSize?: number; totalChunks?: number }) {
  if (typeof window === 'undefined') return
  localStorage.setItem(storageKey(file), JSON.stringify(data))
}

function clearStoredSession(file: File) {
  if (typeof window === 'undefined') return
  localStorage.removeItem(storageKey(file))
}

function isAbortError(err: any) {
  return err?.name === 'AbortError'
}

export default function UploadForm() {
  const [file, setFile] = useState<File | null>(null)
  const [state, setState] = useState<UploadState>('idle')
  const [progress, setProgress] = useState(0)
  const [videoId, setVideoId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [totalChunks, setTotalChunks] = useState(0)
  const [chunkSize, setChunkSize] = useState<number | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  // Refs, not state: a double-click fires two handlers before the next render,
  // so state alone can't guard against a second concurrent uploadFile run.
  const inFlightRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  // Abort any in-flight upload when the component unmounts
  useEffect(() => () => abortRef.current?.abort(), [])

  const resetSelection = (f: File) => {
    abortRef.current?.abort()
    setFile(f)
    setState('idle')
    setProgress(0)
    setError(null)
    setVideoId(null)
    setTotalChunks(0)
    setChunkSize(null)
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.[0]) {
      resetSelection(e.target.files[0])
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    if (e.dataTransfer.files?.[0]) {
      resetSelection(e.dataTransfer.files[0])
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
  }

  const uploadFile = async () => {
    if (!file || inFlightRef.current) return
    inFlightRef.current = true

    const ac = new AbortController()
    abortRef.current = ac
    const { signal } = ac

    setState('uploading')
    setError(null)

    let sessionId: string | null = null
    let vid: string | null = null
    let serverChunkSize: number | null = chunkSize
    let serverTotalChunks: number = totalChunks
    let received: Set<number> = new Set()

    try {
      // Resume check: if a stored session exists, try to resume it
      const stored = getStoredSession(file)
      if (stored) {
        try {
          const statusRes = await fetch(`${API_URL}/api/uploads/${stored.sessionId}/status`, { signal })
          if (statusRes.ok) {
            const statusData: StatusResponse = await statusRes.json()
            if (statusData.status === 'pending') {
              sessionId = statusData.sessionId
              vid = stored.videoId
              serverTotalChunks = statusData.totalChunks
              setTotalChunks(statusData.totalChunks)
              received = new Set(statusData.receivedChunks || [])
              // try to keep chunkSize from storage if available
              if (stored.chunkSize) {
                serverChunkSize = stored.chunkSize
                setChunkSize(stored.chunkSize)
              } else if (serverTotalChunks > 0) {
                // fallback: derive chunkSize
                serverChunkSize = Math.ceil(file.size / serverTotalChunks)
                setChunkSize(serverChunkSize)
              }
              // update progress based on already received
              const already = received.size
              setProgress(serverTotalChunks ? Math.round((already / serverTotalChunks) * 100) : 0)
            } else {
              // complete/failed/expired -> init fresh
              clearStoredSession(file)
            }
          } else if (statusRes.status === 404 || statusRes.status === 410) {
            // session definitively gone -> init fresh
            clearStoredSession(file)
          } else {
            // transient server error: keep the stored session and init fresh;
            // a successful init overwrites it anyway
          }
        } catch (err) {
          if (signal.aborted) throw err
          // network error: the session may still be resumable later, so keep
          // the stored session and fall through to a fresh init
        }
      }

      // If no resumable session, init fresh
      if (!sessionId) {
        try {
          const initRes = await fetch(`${API_URL}/api/uploads/init`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fileName: file.name,
              fileSize: file.size,
              mimeType: file.type || 'video/mp4',
            }),
            signal,
          })
          if (!initRes.ok) {
            const text = await initRes.text()
            let msg = text
            try {
              const j = JSON.parse(text)
              msg = j.error || j.message || text
            } catch {}
            throw new Error(msg || `Init failed (${initRes.status})`)
          }
          const session: InitResponse = await initRes.json()
          sessionId = session.sessionId
          vid = session.videoId
          serverChunkSize = session.chunkSize
          serverTotalChunks = session.totalChunks
          setChunkSize(session.chunkSize)
          setTotalChunks(session.totalChunks)
          setStoredSession(file, {
            sessionId: session.sessionId,
            videoId: session.videoId,
            chunkSize: session.chunkSize,
            totalChunks: session.totalChunks,
          })
          received = new Set()
          setProgress(0)
        } catch (err: any) {
          if (signal.aborted) throw err
          setState('error')
          setError(err?.message || 'Failed to initialize upload')
          return
        }
      }

      if (!sessionId || !vid || !serverChunkSize || !serverTotalChunks) {
        setState('error')
        setError('Upload session not initialized correctly')
        return
      }

      // Ensure storage is consistent (update if needed)
      setStoredSession(file, { sessionId, videoId: vid, chunkSize: serverChunkSize, totalChunks: serverTotalChunks })

      // Upload loop — skip received chunks
      let uploadedCount = received.size

      for (let i = 0; i < serverTotalChunks; i++) {
        if (signal.aborted) throw new DOMException('Upload aborted', 'AbortError')
        if (received.has(i)) continue

        const start = i * serverChunkSize
        const end = Math.min(start + serverChunkSize, file.size)
        const blob = file.slice(start, end)

        let res: Response | null = null
        let lastErr: any = null

        for (let attempt = 0; attempt < CHUNK_RETRIES; attempt++) {
          try {
            const fd = new FormData()
            fd.append('chunk', blob, 'chunk')
            res = await fetch(`${API_URL}/api/uploads/${sessionId}/chunk`, {
              method: 'PUT',
              headers: { 'X-Chunk-Index': String(i) },
              body: fd,
              signal,
            })
            if (res.ok) break
            // client errors (except 408/429) won't succeed on retry
            if (res.status < 500 && res.status !== 408 && res.status !== 429) break
          } catch (err) {
            if (signal.aborted) throw err
            lastErr = err
            res = null
          }
          if (attempt < CHUNK_RETRIES - 1) {
            await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
          }
        }

        if (!res || !res.ok) {
          let msg = `Chunk ${i} failed${res ? ` (${res.status})` : ''}`
          if (res) {
            try {
              const text = await res.text()
              const j = JSON.parse(text)
              msg = j.error || j.message || text || msg
            } catch {}
          } else if (lastErr) {
            msg = `Chunk ${i} failed: ${lastErr.message || 'network error'}`
          }
          throw new Error(msg)
        }

        // Sync received set from the server's response
        try {
          const chunkRes = await res.json()
          if (chunkRes.received && Array.isArray(chunkRes.received)) {
            received = new Set(chunkRes.received)
            uploadedCount = received.size
          } else {
            uploadedCount += 1
            received.add(i)
          }
          if (chunkRes.total) {
            serverTotalChunks = chunkRes.total
            setTotalChunks(chunkRes.total)
          }
        } catch {
          uploadedCount += 1
          received.add(i)
        }

        setProgress(Math.round((uploadedCount / serverTotalChunks) * 100))
      }

      // Finalize
      setState('finalizing')
      const completeRes = await fetch(`${API_URL}/api/uploads/${sessionId}/complete`, {
        method: 'POST',
        signal,
      })
      if (!completeRes.ok) {
        let msg = `Complete failed (${completeRes.status})`
        try {
          const j = await completeRes.json()
          if (j.missing) {
            msg = `Missing chunks: ${j.missing.join(', ')}`
          } else {
            msg = j.error || j.message || msg
          }
        } catch {
          const t = await completeRes.text().catch(() => '')
          if (t) msg = t
        }
        throw new Error(msg)
      }
      const completeData = await completeRes.json()
      const finalVideoId = completeData.videoId || vid
      setVideoId(finalVideoId)
      setState('done')
      setProgress(100)
      clearStoredSession(file)
    } catch (err: any) {
      if (signal.aborted || isAbortError(err)) {
        // user picked a new file or the component unmounted; keep the stored
        // session so the upload can be resumed later
        return
      }
      setState('error')
      setError(err?.message || 'Upload failed')
      // keep stored session for resume
    } finally {
      inFlightRef.current = false
    }
  }

  return (
    <div className="upload-form">
      <div className="drop-zone" onDrop={handleDrop} onDragOver={handleDragOver}>
        <input ref={fileInputRef} type="file" onChange={handleFileChange} accept="video/*" className="hidden" />
        <button type="button" className="btn btn-secondary" onClick={() => fileInputRef.current?.click()}>
          Select Video
        </button>
        <p>or drag and drop</p>
        {file && <p>Selected: {file.name} ({(file.size / (1024 * 1024)).toFixed(2)} MB)</p>}
      </div>

      {file && state !== 'done' && (
        <button
          onClick={uploadFile}
          disabled={state === 'uploading' || state === 'finalizing'}
          className="btn btn-primary upload-button"
        >
          {state === 'uploading' ? `Uploading... ${progress}%` : state === 'finalizing' ? 'Finalizing...' : state === 'error' ? 'Retry upload' : 'Upload'}
        </button>
      )}

      {(state === 'uploading' || state === 'finalizing') && (
        <div className="progress-bar">
          <div className="progress-fill" style={{ width: `${progress}%` }} />
        </div>
      )}
      {(state === 'uploading' || state === 'finalizing') && <p className="progress-text">{progress}%</p>}

      {state === 'error' && error && (
        <div className="error-banner">
          <p>{error}</p>
        </div>
      )}

      {state === 'done' && videoId && (
        <div className="success-banner">
          <p>Upload complete!</p>
          <Link href={`/videos/${videoId}`} className="btn btn-primary">
            View video
          </Link>
        </div>
      )}
    </div>
  )
}
