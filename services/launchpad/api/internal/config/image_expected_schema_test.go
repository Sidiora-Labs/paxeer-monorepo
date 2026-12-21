package config

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production"
)

func imageArtifactRepositoryRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("source path unavailable")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", "..", "..", ".."))
}

func TestAPIExpectedSchemaImageArtifact(t *testing.T) {
	root := imageArtifactRepositoryRoot(t)
	schemaPath := filepath.Join(root, "services", "launchpad", "api", "expected-schema.json")
	raw, err := os.ReadFile(schemaPath)
	if err != nil {
		t.Fatalf("read API expected schema: %v", err)
	}
	digest := production.Checksum(raw)
	want, err := production.LoadExpectedSchema(raw, digest)
	if err != nil {
		t.Fatalf("startup parser rejected API expected schema: %v", err)
	}
	if want.Service != "core/api" || want.RuntimeRole != "api_rest_runtime" {
		t.Fatalf("unexpected runtime authority: service=%q role=%q", want.Service, want.RuntimeRole)
	}
	if want.RegistryDigest == strings.Repeat("0", 64) || want.InterfaceDigest == strings.Repeat("0", 64) {
		t.Fatal("catalog manifest fingerprints must come from launchpad-schema expected")
	}
	for schema, fingerprint := range want.Schemas {
		if fingerprint == strings.Repeat("0", 64) {
			t.Fatalf("schema %q has a placeholder fingerprint", schema)
		}
	}
	if len(want.Schemas) < 2 || len(want.Migrations) < 2 || len(want.Privileges) == 0 {
		t.Fatal("generated expected schema is incomplete")
	}

	dockerfile, err := os.ReadFile(filepath.Join(root, "deploy", "launchpad", "Dockerfile.svc"))
	if err != nil {
		t.Fatalf("read service Dockerfile: %v", err)
	}
	dockerfileText := string(dockerfile)
	if !strings.Contains(dockerfileText, `cp services/launchpad/api/expected-schema.json /out/prod/api/expected-schema.json`) {
		t.Fatal("service Dockerfile does not stage the API expected schema")
	}
	if !strings.Contains(dockerfileText, `COPY --from=build --chown=65532:65532 /out/prod /app/prod`) {
		t.Fatal("service Dockerfile does not copy the staged production files")
	}
}
