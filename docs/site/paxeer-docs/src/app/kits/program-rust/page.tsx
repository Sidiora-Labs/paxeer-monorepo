import Link from "next/link";

export default function ProgramRustKitPage() {
  return (
    <main>
      <h1>Program Rust kit</h1>
      <p>
        The published developer inventory measured on <code>2026-12-20</code>
        contains 18 npm packages under the <code>@sidioralabs</code> scope, 3
        PyPI projects, 5 crates.io crates, and 2 Go modules identified by tag.
      </p>
      <p>Published Rust crate identifiers in this inventory:</p>
      <ul>
        <li><code>sidioralabs-chainflow-data-gateway</code></li>
        <li><code>sidioralabs-layerx-program-sdk</code></li>
        <li><code>sidioralabs-layerx-types</code></li>
        <li><code>sidioralabs-layerx-wire</code></li>
        <li><code>sidioralabs-layerx-crypto</code></li>
      </ul>
      <h2>Use a published package</h2>
      <p>
        Select the package for your target language from its public registry
        page and use the version shown there.
      </p>
      <h2>Build held components</h2>
      <p>
        A component that is held from publication must be built from the
        repository source rather than installed from a registry:
      </p>
      <pre>
        <code>{`git clone https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
cargo build --release`}</code>
      </pre>
      <p>
        Return to the <Link href="/kits/rust">Rust developer kit</Link> for
        crate guidance.
      </p>
    </main>
  );
}
