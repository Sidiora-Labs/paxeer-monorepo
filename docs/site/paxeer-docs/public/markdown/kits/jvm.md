<!-- Source: https://docs.paxeer.app/kits/jvm/ -->

# Platform for Java and Kotlin

Connect Java and Kotlin services to the Human and agent APIs.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Publication is planned for the next release of `com.sidiora.layerx:layerx-sdk:0.1.0`.

```
mvn dependency:get -Dartifact=com.sidiora.layerx:layerx-sdk:0.1.0
```

## Quickstart

Use Git, Maven and JDK 21 to run the source examples in the test suite. The install command downloads the artifact. Use the same coordinates in your project dependencies.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
mvn -f sdk/platform/jvm/pom.xml test
```

## Main calls

Create `HttpProductionTransport` with separate origins. Use `ProductionClient.human` for requests and `LocalVerifier` for receipts.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/jvm`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
