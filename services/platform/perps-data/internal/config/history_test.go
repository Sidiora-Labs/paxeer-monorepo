package config_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/stretchr/testify/require"
)

func TestQuoterHistorySettings(t *testing.T) {
	quoterEnv(t)
	cfg, err := config.Quoter.Load()
	require.NoError(t, err)
	require.Nil(t, cfg.Quoting.Guard.HistoryRPCURLs)
	require.Equal(t, 2*time.Hour, cfg.Quoting.Guard.HistoryStaleLimit)
	const urls = "PERPS_QUOTER_HISTORY_RPC_URLS"
	const stale = "PERPS_QUOTER_HISTORY_STALE_LIMIT"
	t.Setenv(urls, "https://old.example/first, http://second.example")
	t.Setenv(stale, "15m")
	cfg, err = config.Quoter.Load()
	require.NoError(t, err)
	require.Equal(t, []string{"https://old.example/first", "http://second.example"}, cfg.Quoting.Guard.HistoryRPCURLs)
	require.Equal(t, 15*time.Minute, cfg.Quoting.Guard.HistoryStaleLimit)
	data, err := json.Marshal(cfg)
	require.NoError(t, err)
	require.NotContains(t, string(data), "old.example")
	require.NotContains(t, cfg.String(), "second.example")
	for _, v := range []string{"0", "-1s", "one"} {
		t.Setenv(stale, v)
		_, err = config.Quoter.Load()
		require.Error(t, err)
	}
	t.Setenv(stale, "2h")
	for _, v := range []string{"", "file:///tmp/missing", "https://old.example,", "ftp://old.example"} {
		t.Setenv(urls, v)
		_, err = config.Quoter.Load()
		require.Error(t, err)
		require.NotContains(t, err.Error(), "old.example")
	}
}
