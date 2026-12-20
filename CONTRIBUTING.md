# Contributing to Paxeer X Network

Paxeer X Network is accounting and settlement software that moves real value. Contributions must preserve deterministic replay, conservation of value, explicit authority and fail-closed behavior.

This project is licensed under the Apache License 2.0. By contributing you agree that your work is licensed under those terms. Sign off every commit under the Developer Certificate of Origin:

```sh
git commit -s
```

Follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Report vulnerabilities only through [SECURITY.md](SECURITY.md). Questions go to the channels in [SUPPORT.md](SUPPORT.md).

## Repository layout

[docs/MONOREPO.md](docs/MONOREPO.md) provides the directory inventory. The current runtime is one Paxeer network: the C17 kernel executes inside `paxd`; the LayerX kernel executes and orders each transaction and builds each block, and validators check and commit it. A transaction receipt is final once its block is committed.

- `apps/` holds the user-facing frontends, `services/` the off-chain programs, `sdk/` the client SDKs, `contracts/` the Solidity contracts, `tests/` the cross-cutting test suites, and `tools/` the developer and release tooling.
- The Paxeer X chain node (`paxd`) is the root Go module (`go.mod`, built through `chain.mk`); its entry point is `daemon/paxd/` and its packages live in root directories such as `node/`, `modules/`, `precompiles/`, `rpc/` and `consensus/`.
- The C17 kernel sources and headers live in `src/` and `include/`; `cmd/` contains tools such as the genesis builder. The node embeds the kernel through [`modules/lxphost/`](modules/lxphost/), which links `build/liblayerx.a` and the Rust programs sandbox archive `programs/target/release/liblayerx_programs_sandbox.a`. These are native library build boundaries within the same network.
- `sdk/js/` is the first-party `@sidioralabs/pax-cosmos` package, edited in place and aligned to the protos of this repository.
- `core/deps/` and several directories under `tools/` are vendored upstream snapshots. Each has a `VENDOR.kvx` pin record, and `scripts/ci/vendor-verify.sh <dir>` proves the directory equals the pinned upstream commit. Do not edit them in place; change the upstream repository and re-pin.

## Specifications come first

Planned work is defined in KVX specifications under [`spec/`](spec/). Each feature directory holds a `spec.kvx` with requirements, acceptance criteria and a task list; each task has a status, a dependency wave, the tasks it requires, the paths it touches and one `verify_cmd`. [spec/workflow.kvx](spec/workflow.kvx) is the working contract and names the active feature.

Working a task:

1. Read [GOTCHA.kvx](GOTCHA.kvx), the repository's append-only ledger of known pitfalls, and the feature's `spec.kvx`.
2. Take the next pending task whose required tasks are done, and mark it `in_progress`.
3. Implement the whole task before building or testing it.
4. Qualify it: format the touched files, run its declared build and run its `verify_cmd`. Repair failures the task caused within the declared time and repair budget, with at most two repair cycles. Record unrelated or pre-existing failures in the feature's `qualification.kvx` instead of chasing them.
5. Run `cg spec done <id>` for the owning feature without `--force`; mark the task `done` only when the declared verification and graph checks pass. Record the verified revision, command, exit code and evidence log path. Follow any task-specific gate wrappers and scope limits.

A change to planned behavior changes the specification in the same pull request. A reproducible defect can be fixed without a spec task; link the issue instead.

Files generated from KVX are not edited by hand: `AGENTS.md`, `CLAUDE.md` and the other IDE rule files are rendered from `spec/workflow.kvx` by `tools/specgen`. `make specgen-lint` checks that they are current.

## Product documentation

Explain behavior, configuration and limits directly. Link tests with labels that
say what they check. Keep numbered task, decision, gotcha, audit and repair
history in contributor records rather than product guides. Test filenames may
remain in code spans and commands so readers can locate and run them.

Specification references belong here and in the
[specifications](spec/). Product guides should link
the relevant implementation, API contract or user-facing guide instead.

## Commits

- Sign off every commit (`git commit -s`).
- One logical change per commit. The first line is a plain sentence that starts with a verb and says what changed; release notes are generated from first lines by `git-cliff` with [.github/cliff.toml](.github/cliff.toml), which groups them by that leading verb (Add, Fix, Remove, Document, Test and so on).
- When the commit implements a specification task, end the message with the feature tag, for example `[spec:monorepo-layout]`.
- State what was verified and only what actually ran.

## Toolchains

- Go: the version in `go.mod` (the release build refuses any other)
- C17 for the embedded kernel (`-std=c17` in the root `Makefile`)
- Rust 1.91.1 (`rust-toolchain.toml`)
- Solidity 0.8.27 for the root Foundry project (`foundry.toml`)
- Node.js for the TypeScript apps and SDKs; each workspace declares its own package manager

The development container under [.devcontainer/](.devcontainer/) provides a development environment. Chain node builds require `CGO_ENABLED=1`, the kernel and programs sandbox archives, the evmone shared library, and OpenSSL development libraries; `make paxeer-build` builds the native archives before linking `paxd`. The merged-network [test plan](spec/layerx-merge/docs/plans/test-plan.md#toolchains-and-native-dependencies) describes toolchain boundaries and native dependencies.

## Gates

Finish the task implementation before building or testing. Run only the task's declared build and verification commands. The following targets show the available build and test boundaries; they are not a per-task checklist.

```sh
make build             # embedded kernel library and genesis builder
make test              # native kernel test suite
make test-contracts    # Foundry tests of the root contracts
make paxeer-build      # paxd with embedded kernel and programs sandbox
make paxeer-test       # paxd unit tests
make paxeer-lint       # golangci-lint over the chain node
make public-audit      # publication audit: pinned actions, required files, secrets
make specgen-lint      # generated rule files match spec/workflow.kvx
```

`scripts/ci/layout-check.sh <old-path> [<old-path> ...]` checks the Git index and selected root-relative build, CI, deployment and tool configuration files for the specified old paths. The pre-commit hooks in `.pre-commit-config.yaml` check whitespace, Markdown, YAML, `cargo fmt` and `forge fmt`. Component targets include `make agent-build`, `make human-build` and `make bridge-test-evm`.

`make ci`, `make paxeer-ci` and `make monorepo-ci` are aggregate gates; they run at release boundaries rather than on every change. `make ci` includes sanitizer and reproducibility runs. Merged-network acceptance coverage, domain ownership and release qualification are described in the [test plan](spec/layerx-merge/docs/plans/test-plan.md); use the owning specification's declared gates for execution, ledger, replay, recovery and cross-architecture changes.

## Pull requests

- Branch from `main` and keep the change narrow.
- Complete [the pull request template](.github/pull_request_template.md): the specification task or requirement, the compatibility impact, and every command you ran with its exit code.
- Call out any gate you could not run and why.
- Pull requests run the GitHub Actions workflows under `.github/workflows/`, including CodeQL analysis and an offline check of relative Markdown links.

Reviewers may ask for negative tests, replay vectors or migration analysis when a change crosses a trust boundary. A passing local run is not authorization to deploy contracts, run validators or handle real assets.

## Rules that are never relaxed

- Do not relax an assertion, loosen a bound, widen a type, add a silent fallback, skip or delete a test, or disable a check to make something pass. If the code and a check disagree, leave both intact and explain the conflict.
- Do not add stub, mock, placeholder or fake implementations to satisfy tests. Test real code paths with real types.
- Preserve canonical byte encodings and result-code assignments.
- Use checked fixed-width integer arithmetic on consensus-critical paths. Floating point is prohibited in state transition functions.
- Keep `402LXP` as the only balance writer in the kernel. Modules emit validated transfer sets.
- Keep network access, wall-clock time, filesystem enumeration order and database iteration order out of deterministic state transitions.
- Reject malformed or non-canonical input explicitly and transactionally.
- Never commit credentials, keys or `.env` files.
