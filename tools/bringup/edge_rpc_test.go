package bringup

import (
	"bytes"
	"os"
	"strings"
	"testing"
)

// These fixtures capture the complete sites after helper and member routing.
func TestRenderEdgeRPCSites(t *testing.T) {
	for _, tc := range []struct {
		name, fixture string
		tls, shared   bool
	}{
		{"dedicated", "tls", true, false},
		{"shared", "shared", true, true},
		{"acme", "acme", false, false},
		{"acme-shared", "acme", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			want, err := os.ReadFile("testdata/edge_rpc_" + tc.fixture + ".conf")
			if err != nil {
				t.Fatal(err)
			}
			pool := []string{"one.example.test", "two.example.test"}
			var site bytes.Buffer
			if err := RenderEdgeRPC(&site, "pool.example.test", pool, pool[1:], "/var/www/acme", "/etc/certs", "192.0.2.53", tc.tls, tc.shared, true); err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(site.Bytes(), want) {
				t.Fatalf("rendered site differs from %s fixture:\n%s", tc.fixture, site.String())
			}
		})
	}
}

func TestEdgeRPCHelperContract(t *testing.T) {
	page, err := os.ReadFile("testdata/edge_rpc_tls.conf")
	if err != nil {
		t.Fatal(err)
	}
	row := EdgeRoute{"pool.example.test", "rpc", "-", "443", "rpc", "-"}
	site := string(page)
	checkEdgeRPCMembers(t, site)
	for _, change := range []struct{ from, to string }{
		{"max_fails=0 down;", "max_fails=2 fail_timeout=10s down;"},
		{"http://$edge_rpc_target;", "http://edge_rpc_pool;"},
		{"'' edge_rpc_old_tx;", "'' edge_rpc_pool;"},
		{":18690 max_fails=0;", ":18692 max_fails=0;"},
		{":18691 backup;", ":18692 backup;"},
		{"listen 127.0.0.1:18691;", "listen 127.0.0.1:18692;"},
	} {
		if _, err := EdgeRouteContract(row, strings.Replace(site, change.from, change.to, 1)); err == nil {
			t.Errorf("accepted site with %q replaced by %q", change.from, change.to)
		}
	}
}

func TestRenderEdgeRPCDirect(t *testing.T) {
	for _, shared := range []bool{false, true} {
		var site bytes.Buffer
		pool := []string{"one.example.test", "two.example.test"}
		if err := RenderEdgeRPC(&site, "pool.example.test", pool, pool[1:], "/var/www/acme", "/etc/certs", "127.0.0.1", true, shared, false); err != nil {
			t.Fatal(err)
		}
		text := site.String()
		for _, absent := range []string{"edge_rpc_old_tx", "$edge_rpc_target", ":18690", ":18691"} {
			if strings.Contains(text, absent) {
				t.Errorf("direct site contains %q", absent)
			}
		}
		servers, err := edgeBlocks(text, "server")
		if err != nil || len(servers) != 4 {
			t.Fatalf("unexpected direct servers: %d, %v", len(servers), err)
		}
		public := servers[len(servers)-1]
		for k, v := range map[string]string{
			"server_name":                 "pool.example.test",
			"proxy_pass":                  "http://edge_rpc_pool",
			"proxy_next_upstream":         "http_503 non_idempotent",
			"proxy_next_upstream_tries":   "0",
			"proxy_next_upstream_timeout": "12s",
		} {
			if err := edgeDirective(public, k, v); err != nil {
				t.Error(err)
			}
		}
		if strings.Count(text, "if ($edge_rpc_unsent)") != len(pool) || !strings.Contains(text, "map $upstream_connect_time $edge_rpc_unsent") {
			t.Error("missing unsent guard")
		}
		checkEdgeRPCMembers(t, text)
	}
}

func checkEdgeRPCMembers(t *testing.T, site string) {
	t.Helper()
	row := EdgeRoute{"pool.example.test", "rpc", "-", "443", "rpc", "-"}
	active, err := EdgeRouteContract(row, site)
	if err != nil || len(active) != 1 || active[0] != "one.example.test" {
		t.Fatalf("active members %v, error %v", active, err)
	}
}

func TestEdgeRPCLegacyContract(t *testing.T) {
	page, err := os.ReadFile("testdata/edge_rpc_legacy.conf")
	if err != nil {
		t.Fatal(err)
	}
	checkEdgeRPCMembers(t, string(page))
}
