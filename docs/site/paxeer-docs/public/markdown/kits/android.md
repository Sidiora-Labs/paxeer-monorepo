<!-- Source: https://docs.paxeer.app/kits/android/ -->

# Android

Connect a mobile app to the Human API with brokered sessions.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Use this coordinate after the next release of `com.sidiora.layerx:layerx-android:0.1.0`.

```
mvn dependency:get -Dartifact=com.sidiora.layerx:layerx-android:0.1.0
```

## Quickstart

Use Git, Maven and JDK 21 to run the source examples in the test suite. The install command downloads the artifact. Use the same coordinates in your project dependencies.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
mvn -f sdk/integrations/android/examples/quickstart/pom.xml compile exec:java
```

## Main calls

Use `BrokeredSessionTokenProvider` with `AndroidHttpTransport`. Track delivered events with `FileEventDeliveryStore`.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/integrations/android`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
