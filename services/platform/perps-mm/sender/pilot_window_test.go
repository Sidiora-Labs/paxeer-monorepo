package sender

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
)

// Every placement that reaches the node must already stand in the journal on
// disk, with its client id owned there: a restart after a crash at that moment
// has nothing else to recognise the order by. A cancel does not wait for the
// disk: the way out of the book must not depend on it.
func TestPilotJournalWindowOnDiskAtSend(t *testing.T) {
	var mu sync.Mutex
	var faults []string
	places, cancels := 0, 0
	runFakeServe(t, func(n *fakeNode, cfg *PilotConfig) {
		dir := cfg.Directory
		front := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			body, _ := io.ReadAll(r.Body)
			var q struct {
				Method string
				Params []string
			}
			if json.Unmarshal(body, &q) == nil && q.Method == "eth_sendRawTransaction" && len(q.Params) == 1 {
				fault, place := journalLacks(filepath.Join(dir, "journal.json"), q.Params[0])
				mu.Lock()
				if fault != "" {
					faults = append(faults, fault)
				} else if place {
					places++
				} else {
					cancels++
				}
				mu.Unlock()
			}
			r.Body = io.NopCloser(bytes.NewReader(body))
			n.handle(w, r)
		}))
		t.Cleanup(front.Close)
		cfg.RPC = front.URL
	}, 4*time.Second)
	mu.Lock()
	defer mu.Unlock()
	if len(faults) != 0 {
		t.Fatalf("%d sends ahead of the journal, first: %s", len(faults), faults[0])
	}
	if places < 6 || cancels < 6 {
		t.Fatalf("too few sends seen: places=%d cancels=%d", places, cancels)
	}
}

func journalLacks(file, raw string) (fault string, place bool) {
	b, err := hexutil.Decode(raw)
	if err != nil {
		return err.Error(), false
	}
	tx := new(types.Transaction)
	if err = tx.UnmarshalBinary(b); err != nil {
		return err.Error(), false
	}
	if b, err = os.ReadFile(file); err != nil {
		return err.Error(), false
	}
	var j pilotJournal
	if err = json.Unmarshal(b, &j); err != nil {
		return err.Error(), false
	}
	for _, a := range j.Attempts {
		if a.Hash != tx.Hash() {
			continue
		}
		place = a.Intent.Request.Method == Place
		if place && !j.Owned[a.Intent.Client.String()] {
			return "placement not owned on disk: " + a.Hash.Hex(), place
		}
		return "", place
	}
	if len(tx.Data()) >= 4 && hexutil.Encode(tx.Data()[:4]) == "0x51ba46e1" { // cancelByCloid
		return "", false
	}
	return "not in the journal on disk: " + tx.Hash().Hex(), false
}
