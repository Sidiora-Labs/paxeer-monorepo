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
