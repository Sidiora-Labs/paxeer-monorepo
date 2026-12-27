// Package testnode checks optional integration test dependencies.
package testnode

import (
	"os"
	"testing"
)

// Endpoint returns a node endpoint exported by the local qualification script.
func Endpoint(t testing.TB, name string) string {
	t.Helper()
	return required(t, name, "run tools/qualification/localnode/v6120-node.sh --env-out FILE and source FILE")
}

// DatabaseURL checks the database address before any connection is opened.
func DatabaseURL(t testing.TB) string {
	t.Helper()
	return required(t, "PERPS_DATA_TEST_DATABASE_URL", "provide a disposable PostgreSQL database")
}

func FeedOrigin(t testing.TB) string {
	t.Helper()
	return required(t, "FEED_ORIGIN", "the spot seed needs a Chainflow PAX order book in addition to the node from tools/qualification/localnode/v6120-node.sh")
}

func required(t testing.TB, name, reason string) string {
	t.Helper()
	value := os.Getenv(name)
	if value == "" {
		message := name + " is unset: " + reason + "."
		if os.Getenv("PERPS_DATA_TEST_REQUIRE_NODE") == "1" {
			t.Fatal(message)
		}
		t.Skip(message)
	}
	return value
}
