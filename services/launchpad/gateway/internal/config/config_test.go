package config

import (
	"strings"
	"testing"
)

// setValid populates the process env with a complete, valid gateway config.
// NODE_ENV defaults to production, so the config carries the production
// bindings Validate checks: the sha256-bound runtime document reference and
// the exact https public origin, which must be one of the CORS origins.
func setValid(t *testing.T) {
	t.Helper()
	for k, v := range map[string]string{
		"GATEWAY_RUNTIME_FILE":   "/app/prod/gateway-runtime.json",
		"GATEWAY_RUNTIME_SHA256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		"PUBLIC_URL":             "https://web.example",
		"CORS_ALLOWED_ORIGINS":   "https://web.example",
		"REDIS_URL":              "redis://localhost:6379",
		"GATEWAY_JWT_SECRET":     "super-secret-signing-key",
		"SOCIAL_HTTP_URL":        "http://social:3000",
		"SOCIAL_WS_URL":          "ws://social:3000",
		"METADATA_UPLOAD_URL":    "http://metadata:3000",
		"S3_ENDPOINT":            "https://acc.r2.cloudflarestorage.com",
		"S3_ACCESS_KEY_ID":       "ak",
		"S3_SECRET_ACCESS_KEY":   "sk",
		"METADATA_BUCKET":        "kl-metadata",
	} {
		t.Setenv(k, v)
	}
}

func TestLoad_Valid(t *testing.T) {
	setValid(t)
	// Exercise the declared default even when the process has a deployment port.
	t.Setenv("PORT", "")
	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.Port != 3000 {
		t.Errorf("default Port = %d, want 3000", cfg.Port)
	}
	if cfg.JWTTTLSeconds != 86400 {
		t.Errorf("default JWTTTLSeconds = %d, want 86400", cfg.JWTTTLSeconds)
	}
	if got := cfg.Buckets(); len(got) != 1 || got["token"] != "kl-metadata" {
		t.Errorf("Buckets() = %v, want {token: kl-metadata}", got)
	}
}

func TestLoad_ExplicitPort(t *testing.T) {
	setValid(t)
	t.Setenv("PORT", "8080")
	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.Port != 8080 {
		t.Errorf("configured Port = %d, want 8080", cfg.Port)
	}
}

func TestBuckets_AllThree(t *testing.T) {
	setValid(t)
	t.Setenv("USER_BUCKET", "kl-user")
	t.Setenv("OG_BUCKET", "kl-og")
	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	b := cfg.Buckets()
	if b["token"] != "kl-metadata" || b["user"] != "kl-user" || b["og"] != "kl-og" {
		t.Errorf("Buckets() = %v", b)
	}
}

func TestValidate_Failures(t *testing.T) {
	tests := []struct {
		name    string
		mutate  map[string]string
		wantErr bool
	}{
		{"missing all buckets", map[string]string{"METADATA_BUCKET": ""}, true},
		{"short jwt secret", map[string]string{"GATEWAY_JWT_SECRET": "short"}, true},
		{"bad social url", map[string]string{"SOCIAL_HTTP_URL": "not-a-url"}, true},
		{"bad log level", map[string]string{"LOG_LEVEL": "verbose"}, true},
		{"bad port", map[string]string{"PORT": "70000"}, true},
		{"production without runtime binding", map[string]string{"GATEWAY_RUNTIME_FILE": ""}, true},
		{"production with short runtime digest", map[string]string{"GATEWAY_RUNTIME_SHA256": "abc"}, true},
		{"production plain-http public origin", map[string]string{"PUBLIC_URL": "http://web.example", "CORS_ALLOWED_ORIGINS": "http://web.example"}, true},
		{"production public origin with path", map[string]string{"PUBLIC_URL": "https://web.example/app"}, true},
		{"production public origin outside CORS", map[string]string{"CORS_ALLOWED_ORIGINS": "https://other.example"}, true},
		{"production duplicate CORS origin", map[string]string{"CORS_ALLOWED_ORIGINS": "https://web.example,https://web.example"}, true},
		{"production cache bound", map[string]string{"OBJECT_CACHE_MAX_BYTES": "2097152"}, true},
		{"production two origins", map[string]string{"CORS_ALLOWED_ORIGINS": "https://web.example,https://app.example"}, false},
		{"ok", nil, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			setValid(t)
			for k, v := range tc.mutate {
				t.Setenv(k, v)
			}
			_, err := Load()
			if (err != nil) != tc.wantErr {
				t.Fatalf("Load err = %v, wantErr = %v", err, tc.wantErr)
			}
		})
	}
}

func TestLoadRejectsInvalidRuntimeAndEdgeValues(t *testing.T) {
	cases := []struct {
		name, key, value, message string
	}{
		{"invalid integer", "PORT", "invalid", "config:"},
		{"missing redis", "REDIS_URL", "", "REDIS_URL is required"},
		{"session lifetime", "GATEWAY_JWT_TTL_SECONDS", "0", "GATEWAY_JWT_TTL_SECONDS"},
		{"nonce lifetime", "GATEWAY_NONCE_TTL_SECONDS", "0", "GATEWAY_NONCE_TTL_SECONDS"},
		{"user upstream", "USER_HTTP_URL", "not-a-url", "USER_HTTP_URL"},
		{"upstream timeout", "UPSTREAM_TIMEOUT_SECONDS", "0", "UPSTREAM_TIMEOUT_SECONDS"},
		{"access key", "S3_ACCESS_KEY_ID", "", "S3_ACCESS_KEY_ID"},
		{"secret key", "S3_SECRET_ACCESS_KEY", "", "S3_SECRET_ACCESS_KEY"},
		{"negative cache", "OBJECT_CACHE_MAX_BYTES", "-1", "OBJECT_CACHE_MAX_BYTES"},
		{"cache lifetime", "OBJECT_CACHE_TTL_SECONDS", "0", "OBJECT_CACHE_TTL_SECONDS"},
		{"upload bound", "MAX_UPLOAD_BYTES", "0", "MAX_UPLOAD_BYTES"},
		{"rate limit", "RATE_LIMIT_MAX", "0", "RATE_LIMIT_MAX"},
		{"rate window", "RATE_LIMIT_WINDOW_SECONDS", "0", "RATE_LIMIT_WINDOW_SECONDS"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			setValid(t)
			t.Setenv(tc.key, tc.value)
			_, err := Load()
			if err == nil || !strings.Contains(err.Error(), tc.message) {
				t.Fatalf("%s: expected %q, got %v", tc.key, tc.message, err)
			}
		})
	}
}

func TestIdentityWebProxyCIDRs(t *testing.T) {
	setValid(t)
	for _, raw := range []string{"0.0.0.0/0", "::/0", "192.0.2.0/24", "10.1.2.3/8", "fc00::/6", "100.0.0.0/8", "invalid", "10.0.0.0/8,"} {
		t.Setenv("GATEWAY_IDENTITY_WEB_PROXY_CIDRS", raw)
		if _, err := Load(); err == nil || strings.Contains(err.Error(), raw) {
			t.Fatal("unsafe range accepted or logged")
		}
	}
	for raw, n := range map[string]int{"": 0, "fc00::/7": 1, "100.64.0.0/10,10.0.0.0/8": 2} {
		t.Setenv("GATEWAY_IDENTITY_WEB_PROXY_CIDRS", raw)
		cfg, err := Load()
		proxies, parseErr := cfg.IdentityWebProxies()
		if err != nil || parseErr != nil || len(proxies) != n {
			t.Fatal("unexpected site proxy configuration")
		}
	}
}
