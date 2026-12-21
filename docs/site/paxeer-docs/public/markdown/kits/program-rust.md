# Program Rust kit

The published developer inventory measured on 2026-12-20 is:

- 18 npm packages under the `@sidioralabs` scope
- 3 PyPI projects
- 5 crates.io crates
- `sidioralabs-chainflow-data-gateway`
- `sidioralabs-layerx-program-sdk`
- `sidioralabs-layerx-types`
- `sidioralabs-layerx-wire`
- `sidioralabs-layerx-crypto`
- 2 Go modules identified by tag

Use the public registry page for a published package and the version shown
there. Published Rust crates are available on crates.io. Use source builds
only for components that are held from publication.

## Building held components

For a component that is held from publication, use the repository source:

```bash
git clone https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
cargo build --release
```

The [Rust developer kit](/kits/rust) contains the general crate guidance.
