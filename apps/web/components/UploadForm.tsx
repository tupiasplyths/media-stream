'use client'

import { useState, useRef } from 'react'
import axios from 'axios'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'
const CHUNK_SIZE = 5 * 1024 * 1024

export default function UploadForm() {
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [videoId, setVideoId] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.[0]) {
      setFile(e.target.files[0])
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    if (e.dataTransfer.files?.[0]) {
      setFile(e.dataTransfer.files[0])
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
  }

  const uploadFile = async () => {
    if (!file) return

    setUploading(true)
    setProgress(0)

    try {
      const { data: session } = await axios.post(`${API_URL}/api/uploads/init`, {
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type,
      })

      const totalChunks = Math.ceil(file.size / CHUNK_SIZE)

      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE
        const end = Math.min(start + CHUNK_SIZE, file.size)
        const chunk = file.slice(start, end)

        await axios.put(`${API_URL}/api/uploads/${session.sessionId}/chunk`, chunk, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Chunk-Index': i.toString(),
          },
        })

        setProgress(Math.round(((i + 1) / totalChunks) * 100))
      }

      const { data: complete } = await axios.post(`${API_URL}/api/uploads/${session.sessionId}/complete`)

      setVideoId(complete.videoId)
      setProgress(100)
    } catch (error) {
      console.error('Upload failed:', error)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="upload-form">
      <div
        className="drop-zone"
        onDrop={handleDrop}
        onDragOver={handleDragOver}
      >
        <input
          ref={fileInputRef}
          type="file"
          onChange={handleFileChange}
          accept="video/*"
          className="hidden"
        />
        <button onClick={() => fileInputRef.current?.click()}>
          Select Video
        </button>
        <p>or drag and drop</p>
        {file && <p>Selected: {file.name}</p>}
      </div>

      {file && (
        <button
          onClick={uploadFile}
          disabled={uploading}
          className="upload-button"
        >
          {uploading ? 'Uploading...' : 'Upload'}
        </button>
      )}

      {uploading && (
        <div className="progress-bar">
          <div
            className="progress-fill"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      {videoId && (
        <p className="success-message">
          Video uploaded! ID: {videoId}
        </p>
      )}
    </div>
  )
}
