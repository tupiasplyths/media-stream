import Link from 'next/link'

export default function Home() {
  return (
    <div className="container">
      <h1>Media Streaming Platform</h1>
      <nav className="navbar">
        <Link href="/">Home</Link>
        <Link href="/upload">Upload</Link>
        <Link href="/videos">Videos</Link>
        <Link href="/streams">Streams</Link>
      </nav>
      <main>
        <h2>Welcome</h2>
        <p>Self-hosted video streaming platform</p>
      </main>
    </div>
  )
}
