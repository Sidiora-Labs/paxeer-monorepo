# paxctl

`paxctl` is the command-line client for Paxeer. The current published
release is **v0.0.70**.

## Build from source

Use this route when a release executable is not available for your platform.
It builds the command from the repository layout without relying on a
module install path for a fork module.

```bash
git clone https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo/tools/paxctl
go build -o ../../bin/paxctl .
../../bin/paxctl --version
```

The resulting executable is `bin/paxctl` at the repository root. Keep the
version reported by the binary at v0.0.70 when using the corresponding
release source.

## Command help

```text
paxctl --help
paxctl <command> --help
```

Run commands from a configured Paxeer project. Use the command help output for
the flags supported by the version you built.
