'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import VideoPlayer from '../../components/VideoPlayer'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

const LIVE_POLL_INTERVAL = 5000

interface Stream {
  id: string
  title: string
  streamKey: string
  status: string
  ingestUrl: string
  playbackUrl: string
  createdAt: string
  live?: boolean
  startedAt?: string
  endedAt?: string
}

export default function StreamsPage() {
  const [streams, setStreams] = useState<Stream[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [creating, setCreating] = useState(false)
  const [newStream, setNewStream] = useState<Stream | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const [watchId, setWatchId] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const fetchStreams = async (showLoading = true) => {
    if (showLoading) setLoading(true)
    if (showLoading) setError(null)
    try {
      const res = await fetch(`${API_URL}/api/streams`)
      if (!res.ok) {
        const t = await res.text().catch(() => '')
        throw new Error(t || `Failed to load streams (${res.status})`)
      }
      const data = await res.json()
      setStreams(Array.isArray(data) ? data : [])
    } catch (err: any) {
      // background polls fail silently — the next tick retries
      if (showLoading) setError(err?.message || 'Network error')
    } finally {
      if (showLoading) setLoading(false)
    }
  }

  useEffect(() => {
    fetchStreams()
    // poll so a stream going live/offline shows up without a manual refresh
    const interval = setInterval(() => fetchStreams(false), LIVE_POLL_INTERVAL)
    return () => clearInterval(interval)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    setCreating(true)
    setCreateError(null)
    try {
      const res = await fetch(`${API_URL}/api/streams`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim() }),
      })
      if (!res.ok) {
        const t = await res.text().catch(() => '')
        let msg = t
        try {
          const j = JSON.parse(t)
          msg = j.error || j.message || t
        } catch {}
        throw new Error(msg || `Create failed (${res.status})`)
      }
      const data: Stream = await res.json()
      setNewStream(data)
      setTitle('')
      fetchStreams()
    } catch (err: any) {
      setCreateError(err?.message || 'Failed to create stream')
    } finally {
      setCreating(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('End this stream?')) return
    try {
      const res = await fetch(`${API_URL}/api/streams/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const t = await res.text().catch(() => '')
        throw new Error(t || `Delete failed (${res.status})`)
      }
      // the API marks the stream ended (keeps history) — refresh instead of
      // removing the row so it doesn't reappear on the next poll
      fetchStreams(false)
      if (watchId === id) setWatchId(null)
      if (newStream?.id === id) setNewStream(null)
    } catch (err: any) {
      alert(err?.message || 'Failed to end stream')
    }
  }

  const markCopied = (key: string) => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    setCopied(key)
    copyTimerRef.current = setTimeout(() => setCopied(null), 1500)
  }

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
  }, [])

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text)
      markCopied(key)
    } catch {
      // fallback
      const el = document.createElement('textarea')
      el.value = text
      document.body.appendChild(el)
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
      markCopied(key)
    }
  }

  const watchingStream = streams.find((s) => s.id === watchId)

  return (
    <div className="container">
      <Link href="/" className="btn btn-secondary">Back</Link>
      <h1>Live Streams</h1>

      <form onSubmit={handleCreate} className="stream-form">
        <input
          type="text"
          placeholder="Stream title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="input"
        />
        <button type="submit" disabled={creating || !title.trim()} className="btn btn-primary">
          {creating ? 'Creating...' : 'Create stream'}
        </button>
      </form>
      {createError && <div className="error-banner"><p>{createError}</p></div>}

      {newStream && (
        <div className="obs-panel">
          <h3>OBS Setup — {newStream.title}</h3>
          <p>Use this as RTMP server + stream key in OBS:</p>
          <div className="copy-row">
            <span className="copy-label">Ingest URL:</span>
            <code className="copy-value">{newStream.ingestUrl}</code>
            <button type="button" onClick={() => copy(newStream.ingestUrl, 'ingest-' + newStream.id)} className="btn btn-secondary btn-sm">
              {copied === 'ingest-' + newStream.id ? 'Copied!' : 'Copy'}
            </button>
          </div>
          <div className="copy-row">
            <span className="copy-label">Stream Key:</span>
            <code className="copy-value">{newStream.streamKey}</code>
            <button type="button" onClick={() => copy(newStream.streamKey, 'key-' + newStream.id)} className="btn btn-secondary btn-sm">
              {copied === 'key-' + newStream.id ? 'Copied!' : 'Copy'}
            </button>
          </div>
          <div className="copy-row">
            <span className="copy-label">Server:</span>
            <code className="copy-value">rtmp://&lt;host&gt;:1935/live</code>
            <span className="meta"> + key above</span>
          </div>
          <p className="meta">Playback URL (HLS): {newStream.playbackUrl}</p>
        </div>
      )}

      {watchingStream && (
        <div className="watch-panel">
          <h3>Watching: {watchingStream.title}</h3>
          <VideoPlayer src={watchingStream.playbackUrl} controls autoPlay muted />
          <button onClick={() => setWatchId(null)} className="btn btn-secondary" style={{ marginTop: '0.5rem' }}>Close player</button>
        </div>
      )}

      {loading ? (
        <p>Loading streams...</p>
      ) : error ? (
        <div className="error-banner">
          <p>{error}</p>
          <button onClick={() => fetchStreams()} className="btn btn-primary" style={{ marginTop: '0.5rem' }}>Retry</button>
        </div>
      ) : streams.length === 0 ? (
        <p>No streams yet</p>
      ) : (
        <div className="stream-list">
          {streams.map((s) => (
            <div key={s.id} className="stream-row">
              <div className="stream-info">
                <h3>{s.title}</h3>
                {s.live && <span className="badge badge-live">LIVE</span>}
                {!s.live && <span className="badge badge-pending">{s.status}</span>}
                <p className="meta">{new Date(s.createdAt).toLocaleString()}</p>
              </div>
              <div className="stream-actions">
                <button onClick={() => setWatchId(s.id)} className="btn btn-primary btn-sm">Watch</button>
                {!s.endedAt && <button onClick={() => handleDelete(s.id)} className="btn btn-danger btn-sm">End stream</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
