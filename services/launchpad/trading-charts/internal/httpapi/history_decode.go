package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"runtime"

	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"golang.org/x/sync/errgroup"
)

// Validate the envelope once and independent candles in bounded parallel
// batches. Keep the generated schema checks on every item and the array bound.
func decodeCandlePage(ctx context.Context, raw []byte, dst *interfaces.CandlesResponse) error {
	var envelope, data map[string]json.RawMessage
	var items []json.RawMessage
	if json.Unmarshal(raw, &envelope) != nil || json.Unmarshal(envelope["data"], &data) != nil || json.Unmarshal(data["items"], &items) != nil || items == nil || len(items) > MaxCanonicalHistoryBars {
		return errors.New("invalid canonical candle page")
	}
	data["items"] = json.RawMessage("[]")
	envelope["data"], _ = json.Marshal(data)
	header, _ := json.Marshal(envelope)
	if err := interfaces.ValidateJSON("CandlesResponse", header); err != nil {
		return err
	}
	if err := json.Unmarshal(header, dst); err != nil {
		return err
	}
	dst.Data.Items = make([]interfaces.Candle, len(items))
	group, worker := errgroup.WithContext(ctx)
	n := min(len(items), runtime.GOMAXPROCS(0), 8)
	for i := 0; i < n; i++ {
		group.Go(func() error {
			for j := i; j < len(items); j += n {
				if err := worker.Err(); err != nil {
					return err
				}
				if err := interfaces.ValidateJSON("Candle", items[j]); err != nil {
					return err
				}
				if err := json.Unmarshal(items[j], &dst.Data.Items[j]); err != nil {
					return err
				}
			}
			return nil
		})
	}
	return group.Wait()
}
