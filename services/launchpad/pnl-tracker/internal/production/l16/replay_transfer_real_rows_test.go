package l16

import (
	"bufio"
	"encoding/json"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

func TestReplayTransferRealRowsUseSettlementLink(t *testing.T) {
	f, err := os.Open("testdata/pnl14-real-rows.txt")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var records []EconomicRecord
	var fill accounting.FillV1
	var replay RebuildSnapshot
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		parts := strings.SplitN(scanner.Text(), "|", 3)
		if len(parts) < 2 {
			t.Fatalf("malformed row: %q", scanner.Text())
		}
		switch parts[0] {
		case "archive":
			var record EconomicRecord
			if err := json.Unmarshal([]byte(parts[2]), &record); err != nil {
				t.Fatal(err)
			}
			record.Leg.Predecessor = ""
			record.State = Inventory{}
			records = append(records, record)
		case "fill":
			fill, err = accounting.DecodeFillV1([]byte(parts[2]))
			if err != nil {
				t.Fatal(err)
			}
		case "snap":
			match := regexp.MustCompile(`"state": (\{.*\}), "height": ([0-9]+),`).FindStringSubmatch(parts[len(parts)-1])
			if len(match) != 3 {
				t.Fatalf("snapshot prefix missing state and height: %q", parts[len(parts)-1])
			}
			if err := json.Unmarshal([]byte(match[1]), &replay.State); err != nil {
				t.Fatal(err)
			}
			replay.Height, err = strconv.ParseInt(match[2], 10, 64)
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if len(records) != 9 || fill.SourceFillID == "" || replay.Height == 0 {
		t.Fatalf("fixture incomplete records=%d fill=%q height=%d", len(records), fill.SourceFillID, replay.Height)
	}
	snapshotState := replay.State
	state := Empty()
	previous := ""
	for i := range records {
		records[i].Leg.Predecessor = previous
		var foldErr error
		if records[i].Leg.Kind == sideSell || records[i].Leg.Kind == movementOutgoing || records[i].Leg.Kind == movementBurn {
			state, _, foldErr = Dispose(state, records[i].Leg.Quantity, records[i].Leg.ActualUSDL)
		} else {
			state, foldErr = Apply(state, records[i].Leg)
		}
		if foldErr != nil {
			t.Fatal(foldErr)
		}
		records[i].State = state
		previous, err = records[i].Leg.Identity.Key()
		if err != nil {
			t.Fatal(err)
		}
	}
	replay.Generation = "g1"
	replay.Partition = "125:" + records[0].Leg.Wallet + ":" + records[0].Leg.Token
	replay.LastIdentity = previous
	if state != snapshotState {
		t.Fatalf("archive fold state=%+v does not match supplied snapshot=%+v", state, snapshotState)
	}
	replay.State = state
	row := portfolioRow{LogicalPartition: replay.Partition, Inventory: state, Fill: fill}
	got, explained, err := reconcileReplayRecords(records[0].Leg.Wallet, row, replay, records)
	if err != nil || !explained || got != state {
		t.Fatalf("real rows not explained: state=%+v explained=%v err=%v", got, explained, err)
	}
}
