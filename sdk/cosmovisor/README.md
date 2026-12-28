# Cosmovisor Quick Start

`cosmovisor` is a small process manager for Cosmos SDK application binaries such as `paxd`. It runs the binary as a subprocess and scans its output for the upgrade message that the [`x/upgrade`](../x/upgrade/spec/README.md) module logs when an approved upgrade plan is reached:

```text
UPGRADE "<name>" NEEDED at height: <height>: <info>
```

When it sees that line, `cosmovisor` stops the current binary, switches to the binary for that upgrade (downloading it first if allowed), and optionally restarts the node with the new binary.

*Note: If new versions of the application are not set up to run in-place store migrations, migrations will need to be run manually before restarting `cosmovisor` with the new binary.*

## Installation

`cosmovisor` is its own Go module (`github.com/Sidiora-Labs/Paxeer-X-Network/sdk/cosmovisor`, see [`go.mod`](go.mod)). Build it from the repository root:

```sh
make -C sdk cosmovisor
```

This runs `go build -mod=readonly ./cmd/cosmovisor` and leaves the `cosmovisor` binary in `sdk/cosmovisor/`. `make -C sdk/cosmovisor test` runs its tests.

## Command Line Arguments And Environment Variables

All arguments passed to `cosmovisor` are passed to the application binary (as a subprocess). `cosmovisor` writes the subprocess's stdout and stderr to its own. For this reason, `cosmovisor` does not accept any command-line arguments of its own.

`cosmovisor` reads its configuration from environment variables:

* `DAEMON_HOME` is the location where the `cosmovisor/` directory is kept that contains the genesis binary, the upgrade binaries, and any additional auxiliary files associated with each binary (e.g. `$HOME/.paxeer`). It must be an absolute path.
* `DAEMON_NAME` is the name of the binary itself (e.g. `paxd`).
* `DAEMON_ALLOW_DOWNLOAD_BINARIES` (*optional*), if set to `true`, will enable auto-downloading of new binaries (for security reasons, this is intended for full nodes rather than validators). By default, `cosmovisor` will not auto-download new binaries.
* `DAEMON_RESTART_AFTER_UPGRADE` (*optional*), if set to `true`, will restart the subprocess with the same command-line arguments and flags (but with the new binary) after a successful upgrade. By default, `cosmovisor` stops running after an upgrade and requires the system administrator to manually restart it. Note that `cosmovisor` will not auto-restart the subprocess if there was an error.
* `DAEMON_LOG_BUFFER_SIZE` (*optional*) sets the size, in KiB, of the buffer used to scan each output line. Values smaller than Go's `bufio.MaxScanTokenSize` fall back to that size.

## Folder Layout

`$DAEMON_HOME/cosmovisor` is expected to belong completely to `cosmovisor` and the subprocesses that are controlled by it. The folder content is organized as follows:

```text
.
├── current -> genesis or upgrades/<name>
├── genesis
│   └── bin
│       └── $DAEMON_NAME
└── upgrades
    └── <name>
        └── bin
            └── $DAEMON_NAME
```

The `cosmovisor/` directory includes a subdirectory for each version of the application (i.e. `genesis` or `upgrades/<name>`). Within each subdirectory is the application binary (i.e. `bin/$DAEMON_NAME`) and any additional auxiliary files associated with each binary. `current` is a symbolic link to the currently active directory (i.e. `genesis` or `upgrades/<name>`). The `name` variable in `upgrades/<name>` is the URL-path-escaped name of the upgrade as specified in the upgrade module plan.

Please note that `$DAEMON_HOME/cosmovisor` only stores the *application binaries*. The `cosmovisor` binary itself can be stored in any typical location (e.g. `/usr/local/bin`). The application will continue to store its data in the default data directory (`$HOME/.paxeer` for `paxd`) or the data directory specified with the `--home` flag. `$DAEMON_HOME` is independent of the data directory and can be set to any location. If you set `$DAEMON_HOME` to the same directory as the data directory, you will end up with a configuration like the following:

```text
.paxeer
├── config
├── data
└── cosmovisor
```

## Usage

The system administrator is responsible for:

- installing the `cosmovisor` binary
- configuring the host's init system (e.g. `systemd`, `launchd`, etc.)
- appropriately setting the environmental variables
- manually installing the `genesis` folder
- manually installing the `upgrades/<name>` folders

`cosmovisor` sets `current` to `genesis` on first initialization and switches it
at upgrade time, so binaries can be placed on disk ahead of the upgrade height.
Initialization records `cosmovisor/.initialized`. A missing `current` link is
refused if that marker or `data/upgrade-info.json` exists; restore the selected
link before restarting an initialized installation. Upgrade selection publishes
the replacement symlink atomically.

The application binary's own command-line flags and environment variables work as they do without `cosmovisor`.

## Auto-Download

Generally, `cosmovisor` requires that the system administrator place all relevant binaries on disk before the upgrade happens. However, for people who don't need such control and want an easier setup (for example a non-validating full node), there is another option.

If `DAEMON_ALLOW_DOWNLOAD_BINARIES` is set to `true`, and no local binary can be found when an upgrade is triggered, `cosmovisor` will attempt to download and install the binary itself. It does not download if `upgrades/<name>` already exists. The plan stored in the upgrade module has an info field, which is printed at the end of the upgrade message. There are two valid formats to specify a download in that field:

1. Store an os/architecture -> binary URI map in the upgrade plan info field as JSON under the `"binaries"` key. An `"any"` entry is used when there is no entry for the node's os/architecture. For example:

```json
{
  "binaries": {
    "linux/amd64": "https://<host>/paxd.zip?checksum=sha256:<sha256 hex>"
  }
}
```

2. Store a link to a file that contains all information in the above format (e.g. if you want to specify lots of binaries, changelog info, etc. without filling up the blockchain). For example:

```text
https://<host>/upgrade-info.json?checksum=sha256:<sha256 hex>
```

Each initial URL must carry a checksum. A reference or binary URL without
one is refused before any request to that URL. Use an absolute HTTP or HTTPS
URL with exactly one query parameter, either `checksum=sha256:` followed by
64 hexadecimal digits or `checksum=sha512:` followed by 128 hexadecimal
digits. Credentials, fragments, additional parameters, local paths, getter
prefixes and other schemes are refused.

HTTP requests never follow redirects. Each HTTPS download can follow up to
five HTTPS redirects, including to another host. Redirect targets may carry
signed query parameters, but cannot contain credentials or fragments.
Cosmovisor requests identity encoding on every hop and verifies the final
bytes against the checksum from the initial URL. Use the initial binary
URL's path to specify the archive or compression suffix.

Obtain the expected digest from a trusted source. Cosmovisor removes the
checksum query before requesting each file and checks the response bytes
before parsing the reference JSON or unpacking the binary. For an archive,
hash the archive itself. Reference files are limited to 4 MiB.

Use a raw executable, a ZIP file (`.zip`), or a tar archive (`.tar`).
Gzip, bzip2, XZ and Zstandard compression are supported for raw files and
tar archives using the corresponding `.gz`, `.bz2`, `.xz` or `.zst` suffix.
An archive may contain a single regular file or multiple files with the
daemon at `bin/$DAEMON_NAME` or `$DAEMON_NAME` at the root. Only the daemon
is installed. Links and ambiguous daemon entries are refused.

If a download or verification fails, you can place an executable at
`upgrades/<name>/bin/$DAEMON_NAME` and restart. Cosmovisor uses an existing
executable without fetching anything.

To create a sha256 checksum on Linux, use the `sha256sum` utility. For example, from `sdk/cosmovisor`:

```sh
sha256sum ./testdata/repo/zip_directory/autod.zip
```

You can also use `sha512sum` if you would prefer longer hashes. Whichever you choose, make sure to set the hash algorithm properly in the checksum argument to the URL.

## Proposing an upgrade

On the Paxeer X chain an upgrade plan is created through governance with the `software-upgrade` proposal from `x/upgrade`:

```sh
paxd tx gov submit-proposal software-upgrade <name> --upgrade-height <height> --upgrade-info <info> ...
```

The binary placed in `upgrades/<name>/bin` must register an upgrade handler with the same `<name>`.
