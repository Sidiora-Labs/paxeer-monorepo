import Link from 'next/link'
import { DocsLayout } from '@/components/DocsLayout'
import { metadataFor } from '@/lib/seo'

export const metadata = metadataFor('/kits/program-rust')

export default function Page() {
  return (
    <DocsLayout>
      <div className="page-header">
        <h1 className="page-title">Programs in Rust</h1>
        <p className="page-description">Represent program amounts exactly with checked integer arithmetic.</p>
      </div>
      <p><Link href="/kits">SDKs and tools</Link> / Programs</p>
      <h2>Source build</h2>
      <p>Build <code>sidioralabs-layerx-program-sdk</code> from source, in the monorepo at <code>programs/sdk/rust</code>. The crate is being packaged for crates.io.</p>
      <p>Start in the repository root.</p>
      <pre><code>{"rustup target add wasm32-unknown-unknown\ncargo new --lib --edition 2021 guest\ncd guest\ncargo add --path ../programs/sdk/rust"}</code></pre>
      <h2>Quickstart</h2>
      <p>Set crate-type to ["cdylib"] under [lib] in Cargo.toml. Save as src/lib.rs.</p>
      <pre><code>{"#![no_std]\n\nuse layerx_program_sdk::{entrypoint, program, trap_on_panic, CallResult, ProgramError};\n\ntrap_on_panic!();\nprogram!(low_byte);\nentrypoint!(length);\n\nfn low_byte(input: i64) -> Result<i64, ProgramError> {\n    Ok(input & 255)\n}\n\nfn length(input: &[u8]) -> Result<CallResult, ProgramError> {\n    // The SDK admits at most 1 MiB.\n    CallResult::new(input.len() as u32)\n}"}</code></pre>
      <pre><code>{"cargo build --release --target wasm32-unknown-unknown"}</code></pre>
      <h2>Source</h2>
      <p>See <code>programs/sdk/rust</code> for the package, examples and changelog.</p>
    </DocsLayout>
  )
}
