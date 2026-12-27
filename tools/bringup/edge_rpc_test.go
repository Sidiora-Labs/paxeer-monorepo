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
			if err := RenderEdgeRPC(&site, "pool.example.test", pool, pool[1:], "/var/www/acme", "/etc/certs", "192.0.2.53", tc.tls, tc.shared, true, map[string][]string{
				pool[0]: {"192.0.2.10", "192.0.2.11"},
				pool[1]: {"192.0.2.20"},
			}); err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(site.Bytes(), want) {
				t.Fatalf("rendered site differs from %s fixture", tc.fixture)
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
		{"keepalive 8;", "keepalive 9;"},
		{"keepalive_timeout 30s;", "keepalive_timeout 31s;"},
		{"https://edge_rpc_member_18701;", "https://edge_rpc_member_18702;"},
		{"# one.example.test\n\tserver 192", "# two.example.test\n\tserver 192"},
		{"$time_iso8601 door", "$remote_addr door"},
		{"$time_iso8601 pool", "$request_body pool"},
		{"max_fails=0 down;", "max_fails=2 fail_timeout=10s down;"},
		{"http://$edge_rpc_target;", "http://edge_rpc_pool;"},
		{"'' edge_rpc_old_tx;", "'' edge_rpc_pool;"},
		{":18690 max_fails=0;", ":18692 max_fails=0;"},
		{":18691 backup;", ":18692 backup;"},
		{"listen 127.0.0.1:18691;", "listen 127.0.0.1:18692;"},
	} {
		if !strings.Contains(site, change.from) {
			t.Fatal("invalid mutation")
		}
		if _, err := EdgeRouteContract(row, strings.Replace(site, change.from, change.to, 1)); err == nil {
			t.Error("accepted modified site")
		}
	}
}

func TestRenderEdgeRPCDirect(t *testing.T) {
	for _, shared := range []bool{false, true} {
		var site bytes.Buffer
		pool := []string{"one.example.test", "two.example.test"}
		if err := RenderEdgeRPC(&site, "pool.example.test", pool, pool[1:], "/var/www/acme", "/etc/certs", "127.0.0.1", true, shared, false, nil); err != nil {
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

func TestEdgeRPCAddressFallback(t *testing.T) {
	pool := []string{"one.example.test", "two.example.test"}
	var site bytes.Buffer
	render := func(ip string) error {
		site.Reset()
		return RenderEdgeRPC(&site, "pool.example.test", pool, pool[1:], "/var/www/acme", "/etc/certs", "localhost", true, false, true, map[string][]string{pool[0]: {ip}})
	}
	if err := render("192.0.2.10"); err != nil {
		t.Fatal(err)
	}
	checkEdgeRPCMembers(t, site.String())
	if strings.Count(site.String(), "proxy_pass https://$edge_rpc_member;") != 1 || strings.Contains(site.String(), "edge_rpc_member_18702") {
		t.Fatal("expected dynamic lookup only for missing answer")
	}
	for _, bad := range []string{"::1", "invalid", "192.0.2.10;", "999.1.2.3", "192.0.2.10\n"} {
		if render(bad) == nil || site.Len() != 0 {
			t.Fatal("invalid address accepted")
		}
	}
}
