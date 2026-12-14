package config_test

import (
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/config"
)

func TestRewardBatchSettings(t *testing.T) {
	setBaseEnv(t)
	raw := strings.Repeat(" ", 1<<20-2) + "{}"
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(raw)))
	doc := base64.StdEncoding.EncodeToString([]byte(raw))
	for _, tc := range []struct {
		name, file, inline, sum string
		ok                      bool
	}{
		{"absent", "", "", "", true}, {"legacy", "/batch", "", "", true}, {"limit", "", doc, digest, true},
		{"oversize", "", base64.StdEncoding.EncodeToString([]byte(raw + " ")), fmt.Sprintf("%x", sha256.Sum256([]byte(raw+" "))), false},
		{"missing digest", "", doc, "", false}, {"missing document", "", "", digest, false},
		{"both", "/batch", doc, digest, false}, {"mismatch", "", doc, strings.Repeat("0", 64), false},
		{"unpadded", "", strings.TrimRight(doc, "="), digest, false}, {"newline", "", "e30=\n", fmt.Sprintf("%x", sha256.Sum256([]byte("{}"))), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("PNL_REWARD_BATCH_FILE", tc.file)
			t.Setenv("PNL_REWARD_BATCH_DOCUMENT", tc.inline)
			t.Setenv("PNL_REWARD_BATCH_SHA256", tc.sum)
			c, err := config.Load()
			if (err == nil) != tc.ok || tc.ok && tc.inline != "" && string(c.RewardBatchBytes) != raw {
				t.Fatalf("load: %v", err)
			}
		})
	}
}
