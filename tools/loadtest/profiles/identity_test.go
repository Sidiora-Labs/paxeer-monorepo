package profiles

import (
	"bytes"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestReadOnlyIdentity(t *testing.T) {
	for _, id := range []string{"0x7d", "0x1"} {
		t.Run(id, func(t *testing.T) {
			peer := shippedProfileEndpoint(t, id)
			cmd, err := NewCommand()
			require.NoError(t, err)
			var out bytes.Buffer
			cmd.SetOut(&out)
			cmd.SetArgs([]string{"chain-id", peer.server.URL})
			err = cmd.Execute()
			if id == "0x7d" {
				require.NoError(t, err)
				require.Equal(t, "125\n", out.String())
			} else {
				require.ErrorContains(t, err, "mismatch")
			}
			peer.assert(t, 1, false)
		})
	}
}
