<!-- Source: https://docs.paxeer.app/kits/jvm/ -->

# Platform for Java and Kotlin

Read the chain registry with the Java and Kotlin SDK 0.1.0.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Source build

Build `com.sidiora.layerx:layerx-sdk` from source, in the monorepo at `sdk/platform/jvm`. This Maven coordinate is not in a registry.

With JDK 21 and Maven, install locally from the repository root.

```
mvn -f sdk/platform/jvm/pom.xml install
```

## Quickstart

Add the local SDK dependency at version 0.1.0 to your project POM. Save [Quickstart.java](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/platform/jvm/examples/quickstart/Quickstart.java) beside the POM. Run these commands to print the registered chain count in hexadecimal. The public query needs no wallet.

```
mvn dependency:build-classpath -Dmdep.outputFile=cp
java -cp "$(cat cp)" Quickstart.java
```

## Main calls

Create `HttpProductionTransport` with separate origins. Use `ProductionClient.human` for requests and `LocalVerifier` for receipts.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/jvm`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
