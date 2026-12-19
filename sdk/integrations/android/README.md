# LayerX Android 0.1.0

Use this Java library in an Android wallet to obtain short-lived sessions
from a broker, read the human API and verify receipts and incoming events.

## Install

Use Maven Central and Java 21. The [sample app](sample-app/) targets
Android API 34 with Gradle 8.7 and Android Gradle plugin 8.5.2. Add the
Internet permission to your manifest and this dependency to the app module.

```kotlin
implementation("com.sidiora.layerx:layerx-android:0.1.0")
```

This version targets Paxeer v7.2.0 and requires
`com.sidiora.layerx:layerx-sdk:0.1.0`, resolved transitively after publication.

## Check the installation

Run `mvn -q -f examples/quickstart/pom.xml compile exec:java` with JDK 21.
This standalone JVM program reads the installed library metadata and calls
`eth_chainId` once on the public node listed in
[docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md).
It needs no credentials or application configuration. Expect
`com.sidiora.layerx:layerx-android 0.1.0 chain 125`. A failed request,
invalid response or different chain stops the program with an exception.

```java
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sidiora.layerx.android.LayerXAndroid;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;

public class Quickstart {
    public static void main(String[] args) throws Exception {
        var kit = LayerXAndroid.platform_int_android();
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

## Connect an Android app

Supply `layerx.service_url` for the human API, `layerx.session_broker_url`
for your broker and `layerx.event_public_key.<id>` for each trusted event key.
Keep credentials on the server. Run network and storage work off the UI thread.
The public chain endpoint above serves JSON-RPC. Use your operator's URLs for
the human API and the broker.

| API | Use |
| --- | --- |
| `PublishableConfiguration.of(settings)` | Validate a map of public settings. |
| `LayerXAndroid.create(context, configuration)` | Open the client with app-private delivery storage. Call `close()` when finished. |
| `wallet.client().profile()` | Read a profile asynchronously using a brokered session. |
| `wallet.gate()` | Verify receipts using configured `layerx.receipt_keys`. |
| `wallet.consume(body, headers, handler)` | Verify a signed event and claim its delivery before handling it. |

Inspect `MobileIntegrationException.code()` for configuration, session and
verification failures. Handle exceptional completion of client stages, including
`PlatformSdkException`, before updating the UI. See the
[Android guide](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/platform/content/framework/android.md).

[Source and homepage](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/integrations/android)
| [Report a bug](https://github.com/Sidiora-Labs/paxeer-monorepo/issues/new?title=%5Bsdk%2Fintegrations%2Fandroid%5D%20)
| [Apache-2.0](LICENSE) | [NOTICE](NOTICE)
