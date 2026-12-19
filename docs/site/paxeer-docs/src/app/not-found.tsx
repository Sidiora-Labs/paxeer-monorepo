import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="docs-main" id="main-content">
      <h1>Page not found</h1>
      <p>Go to the <Link href="/">documentation home</Link> or browse <Link href="/kits">SDKs and tools</Link>.</p>
    </main>
  )
}
