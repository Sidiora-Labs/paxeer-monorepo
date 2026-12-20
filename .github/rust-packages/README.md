# Package the Rust kits

From a clean checkout with Python 3.11+, Git, Rust 1.91.1 and OpenSSL development
headers, choose a new directory outside the checkout and run

```sh
python3 .github/rust-packages/stage.py ../rust-stage
```

The script copies the tracked publication files into a temporary Cargo workspace
at that destination. It preserves the library names and assigns the
`sidioralabs-` package names there. Types comes first, then Wire on Types,
then Crypto on both. Program SDK is independent and uses sha2 for both
compilation and its build script. Cargo verifies the packages together before
the script prints SHA-256 sums for the four files in `target/package/`.

Only the staged workspace is for publication. From its root use
`cargo publish --locked -p sidioralabs-layerx-types` and repeat with each
subsequent package name once its dependencies are indexed. The staging
command never publishes.
