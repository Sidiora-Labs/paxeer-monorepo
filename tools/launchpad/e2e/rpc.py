"""Local HTTPS read endpoint for the archive and authority clients."""

import http.server, json, ssl, urllib.request


class RPC(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        data = self.rfile.read(int(self.headers["Content-Length"]))
        payload = json.loads(data)
        for call in payload if isinstance(payload, list) else [payload]:
            if not call["method"].startswith(
                ("eth_get", "eth_chainId", "eth_call", "eth_blockNumber", "net_version", "eth_gasPrice", "eth_estimateGas")
            ):
                return self.send_error(403)
        with urllib.request.urlopen(
            urllib.request.Request(
                "http://127.0.0.1:18407", data, {"Content-Type": "application/json"}
            ),
            timeout=10,
        ) as r:
            body = r.read()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


server = http.server.ThreadingHTTPServer(("127.0.0.1", 18448), RPC)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain("tls.crt", "tls.key")
server.socket = ctx.wrap_socket(server.socket, server_side=True)
server.serve_forever()
