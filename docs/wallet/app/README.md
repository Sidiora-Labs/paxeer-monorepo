# Wallet app documentation

| Path                                                                   | Contents                                                        |
| ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| [architecture](architecture/README.md)                                 | Entry point, routes, providers, server edge, configured origins |
| [architecture/storage-forensics.md](architecture/storage-forensics.md) | Browser storage registry and lifecycle resets                   |
| [api](api/README.md)                                                   | Server routes under `src/app/api`                               |
| [development](development/README.md)                                   | Local setup, scripts and tests                                  |
| [deployment](deployment/README.md)                                     | Container image and runtime configuration                       |
| [operations/runbooks.md](operations/runbooks.md)                       | Recovery runbooks                                               |

The discover list module reads the launchpad ranking for the selected category and returns its pool rows with source `ranking` when any are available. An empty ranking or a failed ranking read leads to the explorer token list, returned with source `explorer` and restricted to ERC-20 tokens with a name and symbol. Explorer rows preserve decimals, decimal price strings or null, market cap, holders, 24-hour volume and icon links. A successful empty ranking remains available if the explorer read fails; when both reads fail, the explorer error is propagated. The query is scoped by chain and category and refreshes every 60 seconds.
