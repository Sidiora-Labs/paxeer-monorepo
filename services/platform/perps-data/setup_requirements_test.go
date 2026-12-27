package perpsdata

import (
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestEndToEndMissingSetupFails(t *testing.T) {
	inputs := []string{e2eDatabaseEnv, e2eRPCEnv, e2eCometEnv}
	for _, journey := range []string{"TestEndToEnd", "TestEndToEndChainMarkets", "TestEndToEndGraphQLMarkets"} {
		for _, strict := range []string{"0", "1"} {
			for present := 0; present < (1<<len(inputs))-1; present++ {
				name := fmt.Sprintf("%s/inputs_%03b", journey, present)
				if strict == "1" {
					name = "strict/" + name
				}
				t.Run(name, func(t *testing.T) {
					t.Setenv("PERPS_DATA_TEST_REQUIRE_NODE", strict)
					for i, name := range inputs {
						value := ""
						if present&(1<<i) != 0 {
							value = "unused-setup-input"
						}
						t.Setenv(name, value)
					}

					// A verbose child reports skip diagnostics even when the parent
					// is quiet. Select only the journey, independent of -run and -skip.
					cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.v", "-test.run=^"+journey+"$")
					raw, err := cmd.CombinedOutput()
					status, code := "SKIP", 0
					if strict == "1" {
						status, code = "FAIL", 1
					}
					if cmd.ProcessState == nil || cmd.ProcessState.ExitCode() != code ||
						!strings.Contains(string(raw), "--- "+status+": "+journey+" (") {
						t.Fatalf("expected %s and exit %d, got %v: %s", status, code, err, raw)
					}
					want := e2eDatabaseEnv + " is unset: provide a disposable PostgreSQL database."
					if present&1 != 0 {
						missing := e2eRPCEnv
						if present&2 != 0 {
							missing = e2eCometEnv
						}
						want = missing + " is unset: run tools/qualification/localnode/v6120-node.sh --env-out FILE and source FILE."
					}
					if !strings.Contains(string(raw), want) {
						t.Fatalf("setup diagnostic = %q, want %q before opening any dependency", raw, want)
					}
				})
			}
		}
	}
}
