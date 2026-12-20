<!-- Source: https://docs.paxeer.app/kits/spring/ -->

# Spring Boot

Protect endpoints with a payment gate in a Spring application.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Source build

Build `com.sidiora.layerx:layerx-spring-boot-starter` from source, in the monorepo at `sdk/integrations/spring`. This Maven coordinate is not in a registry.

With JDK 21 and Maven, install locally from the repository root.

```
mvn -f sdk/platform/jvm/pom.xml install
mvn -f sdk/integrations/spring/pom.xml install
```

## Quickstart

```
mvn -f sdk/integrations/spring/examples/quickstart/pom.xml compile exec:java
```

## Main calls

`LayerXPaymentGateFilter` checks access to a `LayerXResource`. Use `X402` for wire types.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/integrations/spring`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
