<!-- Source: https://docs.paxeer.app/kits/go/ -->

# Platform for Go

Validate an idempotency key before sending a payment request.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Release status

Go 0.1.0 is on hold because its module path points to a repository that does not contain the client.

## Main calls

Use `NewHumanHTTPTransport` with an authorization callback and `NewClient` to create a client. Reuse the same key on retries.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/go`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
