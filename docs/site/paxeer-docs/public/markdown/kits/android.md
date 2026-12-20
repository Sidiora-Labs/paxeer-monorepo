<!-- Source: https://docs.paxeer.app/kits/android/ -->

# Android

Connect a mobile app to the Human API with brokered sessions.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Source build

Build `com.sidiora.layerx:layerx-android` from source, in the monorepo at `sdk/integrations/android`. This Maven coordinate is not in a registry.

With JDK 21 and Maven, install locally from the repository root.

```
mvn -f sdk/platform/jvm/pom.xml install
mvn -f sdk/integrations/android/pom.xml install
```

## Quickstart

```
mvn -f sdk/integrations/android/examples/quickstart/pom.xml compile exec:java
```

## Main calls

Use `BrokeredSessionTokenProvider` with `AndroidHttpTransport`. Track delivered events with `FileEventDeliveryStore`.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/integrations/android`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
