<!-- Source: https://docs.paxeer.app/kits/jvm/ -->

# Platform for Java and Kotlin

Read the chain registry with the Java and Kotlin SDK 0.1.0.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Use JDK 21 and Maven. After publication, add this dependency to your project POM.

```
<dependency>
  <groupId>com.sidiora.layerx</groupId>
  <artifactId>layerx-sdk</artifactId>
  <version>0.1.0</version>
</dependency>
```

## Quickstart

Save [Quickstart.java](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/platform/jvm/examples/quickstart/Quickstart.java) beside the POM. Run these commands to print the registered chain count in hexadecimal. The public query needs no wallet.

```
mvn dependency:build-classpath -Dmdep.outputFile=cp
java -cp "$(cat cp)" Quickstart.java
```

## Main calls

Create `HttpProductionTransport` with separate origins. Use `ProductionClient.human` for requests and `LocalVerifier` for receipts.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/jvm`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
