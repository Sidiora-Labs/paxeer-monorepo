import Link from "next/link";

export default function RustKitPage() {
  return (
    <main>
      <h1>Rust developer kit</h1>
      <p>
        Five Rust crates are published on crates.io as of <code>2026-12-20</code>.
        The published inventory is available through the crates.io registry.
      </p>
      <p>Published Rust crate identifiers:</p>
      <ul>
        <li><code>sidioralabs-chainflow-data-gateway</code></li>
        <li><code>sidioralabs-layerx-program-sdk</code></li>
        <li><code>sidioralabs-layerx-types</code></li>
        <li><code>sidioralabs-layerx-wire</code></li>
        <li><code>sidioralabs-layerx-crypto</code></li>
      </ul>
      <h2>Build from source</h2>
      <p>
        If a component is held from publication, use the repository checkout
        and build the workspace directly:
      </p>
      <pre>
        <code>{`git clone https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
cargo build --release`}</code>
      </pre>
      <p>
        See the <Link href="/kits/program-rust">Program Rust kit</Link> for
        program-specific guidance.
      </p>
    </main>
  );
}
