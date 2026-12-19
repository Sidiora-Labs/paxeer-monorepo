import com.sidiora.layerx.sdk.Chains;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.HexFormat;

class Quickstart {
    public static void main(String[] args) throws Exception {
        var data = HexFormat.of().formatHex(Chains.encodeCall("chainCount"));
        var json = """
            {"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"%s","data":"0x%s"},"latest"]}
            """.formatted(Chains.ADDRESS, data);
        var request = HttpRequest.newBuilder(URI.create("https://api1.mainnet-beta.paxeer.network/"))
            .timeout(Duration.ofSeconds(15)).header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(json)).build();
        var response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
        var body = new ObjectMapper().readTree(response.body());
        System.out.println(body.required("result").asText());
    }
}
