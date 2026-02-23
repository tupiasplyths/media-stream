import Link from 'next/link'

export default function Home() {
  return (
    <div>
      <h1>Media Streaming Platform</h1>
      <nav>
        <Link href="/upload">Upload Video</Link>
      </nav>
      <main>
        <h2>Welcome</h2>
        <p>Self-hosted video streaming platform</p>
      </main>
    </div>
  )
}
