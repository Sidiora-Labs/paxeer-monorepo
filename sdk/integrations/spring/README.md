# LayerX Spring Boot starter 0.1.0

Use this starter in a Spring Boot 4 servlet service to protect resources with
x402 payments and handle signed webhooks. It verifies receipt evidence and
records fulfillment and delivery state for retries.

## Install

Use Java 21 and Spring Boot 4.0.7. Add the following to your Maven dependencies
alongside your servlet web starter. The container supplies Jakarta Servlet.

```xml
<dependency>
  <groupId>com.sidiora.layerx</groupId>
  <artifactId>layerx-spring-boot-starter</artifactId>
  <version>0.1.0</version>
</dependency>
```

This version targets Paxeer v7.2.0 and requires
`com.sidiora.layerx:layerx-sdk:0.1.0`, resolved transitively after publication.

## Check the installation

Run `mvn -q -f examples/quickstart/pom.xml compile exec:java` with JDK 21.
This standalone JVM program reads the installed library metadata and calls
`eth_chainId` once on the public node listed in
[docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md).
It needs no credentials or application configuration. Expect
`com.sidiora.layerx:layerx-spring-boot-starter 0.1.0 chain 125`. A failed request,
invalid response or different chain stops the program with an exception.

```java
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sidiora.layerx.spring.PlatformIntegration;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;

public class Quickstart {
    public static void main(String[] args) throws Exception {
        var kit = PlatformIntegration.platform_int_spring();
        var rpc = URI.create("https://api1.mainnet-beta.paxeer.network/");
        var request = HttpRequest.newBuilder(rpc).timeout(Duration.ofSeconds(15))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString("""
                {"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}
                """)).build();
        try (var client = HttpClient.newHttpClient()) {
            var reply = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (reply.statusCode() != 200) throw new IllegalStateException("HTTP " + reply.statusCode());
            var chain = new ObjectMapper().readTree(reply.body()).path("result").asText();
            if (!"0x7d".equals(chain)) throw new IllegalStateException("Expected chain 125");
            System.out.println(kit.get("name") + " " + kit.get("version") + " chain 125");
        }
    }
}
```

## Connect a servlet application

Start with [application.yaml](example/src/main/resources/application.yaml).
Set the principal, protected path, resource, payment terms and trusted receipt
and webhook public keys under `layerx`. Give `layerx.storage-directory` a
persistent writable location. Invalid or missing required settings fail startup.
Register the handlers below as beans to enable the corresponding filters.

| API | Use |
| --- | --- |
| `LayerXResourceHandler.release` | Supply a protected response after receipt verification. Use `Recoverable` for effects that need recovery. |
| `LayerXWebhookEventHandler.handle` | Process a verified JSON event and its delivery ID. |
| `SellerMiddleware.handle` | Evaluate a payment header and release callback directly. |
| `X402.decodePaymentRequiredHeader` | Read a payment challenge. |

A challenge or refusal returns HTTP 402. Pending settlement returns 202.
For direct calls inspect `MiddlewareException.code()` and handle I/O errors.
See the [paid API example](example/) for handler registration.

[Source and homepage](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/integrations/spring)
| [Report a bug](https://github.com/Sidiora-Labs/paxeer-monorepo/issues/new?title=%5Bsdk%2Fintegrations%2Fspring%5D%20)
| [Apache-2.0](LICENSE) | [NOTICE](NOTICE)
