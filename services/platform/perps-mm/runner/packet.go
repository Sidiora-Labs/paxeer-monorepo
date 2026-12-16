package runner

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/controls"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
)

func write(path string, x any) error {
	b, err := json.MarshalIndent(x, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(b, '\n'), 0600)
}
func WriteDay(dir string, data Summary, page string) error {
	if err := write(filepath.Join(dir, "summary.json"), data); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "owner.md"), []byte(page), 0600)
}

var modules = []string{"contract", "reference", "recorder", "sim", "risk", "quote", "sender", "replay", "controls", "runner"}

type version struct{ Module, Version, SHA256 string }

func versions() ([]version, error) {
	var vs []version
	for _, name := range modules {
		root := filepath.Join("..", name)
		h := sha256.New()
		err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() {
				if path == filepath.Join(root, "packet") {
					return filepath.SkipDir
				}
				return nil
			}
			if d.Name() != "go.mod" && d.Name() != "go.sum" && !strings.HasSuffix(path, ".go") && !strings.HasSuffix(path, ".json") {
				return nil
			}
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			rel, err := filepath.Rel(root, path)
			if err != nil {
				return err
			}
			fmt.Fprintf(h, "%x  %s\n", sha256.Sum256(data), filepath.ToSlash(rel))
			return nil
		})
		if err != nil {
			return nil, err
		}
		vs = append(vs, version{name, "ca6f764f471ef7f5150b34f998f22697e8d324a2 + local source", fmt.Sprintf("%x", h.Sum(nil))})
	}
	return vs, nil
}

type gate struct{ Name, Verdict, File, Reason, SHA256 string }
type packet struct{ Gates []gate }

// Recompute the bridge and walk the compact joins again when sealing.
// An incomplete summary must never inherit an earlier verdict.
func complete(x Summary) bool {
	if x.Final == "" || x.Residual.Head != x.Final || x.Residual.Pending != 0 || x.Residual.Count != 0 ||
		hash(controls.Reconcile(x.Ledger)) != hash(x.Bridge) || len(x.Ledger.Fills) != len(x.FillOrders) {
		return false
	}
	placed := map[string]string{}
	for n, j := range x.Orders {
		if j.Nonce != uint64(n) || j.Decision == "" || j.Reference == "" || j.Veto == "" ||
			j.Frame == "" || j.Included == "" || j.Hash == "" || j.Client == "" || j.Order == "" {
			return false
		}
		switch j.Request.Method {
		case sender.Place:
			if placed[j.Order] != "" {
				return false
			}
			placed[j.Order] = j.Client
		case sender.Cancel:
			if placed[j.Order] != j.Client || j.Request.Target.String() != j.Client || j.Request.Priority == sender.Emergency && j.Stop == "" {
				return false
			}
		default:
			return false
		}
	}
	for _, fill := range x.Ledger.Fills {
		if placed[x.FillOrders[fill.ID]] == "" {
			return false
		}
	}
	return true
}

func digestFile(path string) string {
	b, e := os.ReadFile(path)
	if e != nil || len(b) == 0 {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256(b))
}
func assess(dir string) packet {
	var p packet
	add := func(name, file, reason string, ok bool) {
		v := "FAIL"
		d := digestFile(filepath.Join(dir, file))
		if d == "" {
			reason = "missing evidence"
		} else if ok {
			v = "PASS"
		}
		p.Gates = append(p.Gates, gate{name, v, file, reason, d})
	}
	for _, name := range []string{"burst", "calm", "jump"} {
		file := name + ".json"
		var x Summary
		b, err := os.ReadFile(filepath.Join(dir, file))
		good := err == nil && json.Unmarshal(b, &x) == nil && x.Name == name && x.Decisions > 0 && x.FrameJournal != "" && x.SenderJournal != "" && x.DryJournal == x.FrameJournal && len(x.Orders) > 0 && x.DryCompared == len(x.Orders) && x.Residual.Clear && !x.Bridge.Stop && x.Bridge.Residue.Raw().Sign() == 0 && x.Stop != ""
		good = good && complete(x)
		if name == "burst" {
			good = good && len(x.FillOrders) > 0 && len(x.FillOrders) == len(x.Ledger.Fills) && x.BothMS > 0
		} else {
			good = good && x.Unchanged != "" && x.Recorded == 6001 && x.Recorded == x.Decisions
		}
		add(name+" offline joins, dry equality and equity", file, fmt.Sprintf("%d frames, %d matched attempts, %d fills, residue %s", x.Decisions, x.DryCompared, len(x.FillOrders), x.Bridge.Residue), good)
	}
	page, _ := os.ReadFile(filepath.Join(dir, "owner.md"))
	add("daily owner report", "owner.md", "controls.Page from the calm watchdog journal", len(page) > 0 && strings.Contains(string(page), "2027-01-16"))
	vs, e := versions()
	b, _ := os.ReadFile(filepath.Join(dir, "versions.json"))
	var stored []version
	add("source inventory", "versions.json", "content-addressed local modules", e == nil && json.Unmarshal(b, &stored) == nil && hash(stored) == hash(vs))
	b, _ = os.ReadFile(filepath.Join(dir, "register.json"))
	want, _ := json.MarshalIndent(Defaults(), "", "  ")
	add("register", "register.json", "offline defaults", strings.TrimSpace(string(b)) == string(want))
	b, _ = os.ReadFile(filepath.Join(dir, "tests.txt"))
	for _, test := range required {
		add(test, "tests.txt", "runner test result", strings.Contains(string(b), "--- PASS: "+test+" (") && !strings.Contains(string(b), "FAIL"))
	}
	for _, g := range unproven {
		add(g[0], "unproven.md", g[1], false)
	}
	return p
}

var required = []string{"TestOpen", "TestReturn", "TestUnprovenReturn", "TestStale", "TestHeld", "TestLostReceipt", "TestRewind", "TestWrite", "TestWatch", "TestRestart", "TestEpoch", "TestClock", "TestBound", "TestTiming", "TestTransferFailure", "TestMissingEvidence", "TestDayJoin"}
var unproven = [][2]string{
	{"Simulator correctness", "Complete synthetic tapes only. Full 9.1 keeper edge matrix, historical parity, unsafe admissions and liquidation-free stresses remain unproven."},
	{"Chronology and queues", "Missing warm-up plus 30/7/14 chronological days, queue bounds and 1/3/10 block latency comparisons with synchronized responsive flow."},
	{"Stress", "Missing 1,000 paths per family, worst loss, worst percentile mean, stop overshoot and terminal exit."},
	{"Service and execution", "Sparse days miss 99% presence. Need 90% band, 80% time at 90% depth, incumbent parity, p99 cancels within two blocks and 1200 ms, drain within 6 s and measured capacity."},
	{"Quality windows", "No consecutive clean 15-minute windows at target. Roll back after two failures and pull immediately on safety failure."},
	{"Economics", "Missing 200 episodes per side, calibrated 95% fill and markout intervals and positive paired lower bound net of unwind versus incumbent under central and adverse queues."},
	{"Cold evidence exception", "No verified same-path costs, peer bounds, funded hold or executable exit proof. No trial authority."},
	{"Real-chain dry", "Need 14 additional days without signing, contiguous account and decision comparison, active and funding boundaries, session reopen where applicable, restore, failover, stop, veto and return."},
	{"BTC minimum live", "Needs explicit owner approval, exclusive handoff and attended 15-minute reviews for two hours. Actual inclusion, nonce, fees, gas, funding, queue and removal are unknown."},
	{"BTC scale", "Need 100 episodes with 25 per side, positive net 5/30-block markouts, then separately approved quarter, half and full with 24 clean hours each and 48 before tightening."},
	{"Major tier", "Needs seven clean BTC days, ETH gates and seven joint days with combined stress and drain."},
	{"Remaining eligible markets", "A then S then T require individual proof, 14 clean days per tier, session and hedge evidence. N off. Lean and hedge unapproved."},
}

func Seal(work, dir string) error {
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	vs, err := versions()
	if err != nil {
		return err
	}
	if err = write(filepath.Join(dir, "versions.json"), vs); err != nil {
		return err
	}
	if err = write(filepath.Join(dir, "register.json"), Defaults()); err != nil {
		return err
	}
	var missing strings.Builder
	missing.WriteString("# No authority to trade\n\n")
	for _, g := range unproven {
		fmt.Fprintf(&missing, "## %s\n\n%s\n\n", g[0], g[1])
	}
	if err = os.WriteFile(filepath.Join(dir, "unproven.md"), []byte(missing.String()), 0600); err != nil {
		return err
	}
	inputs := map[string]string{"owner.md": "evidence/calm/owner.md", "tests.txt": "runner.log"}
	for _, n := range []string{"calm", "jump", "burst"} {
		inputs[n+".json"] = "evidence/" + n + "/summary.json"
	}
	for name, src := range inputs {
		b, err := os.ReadFile(filepath.Join(work, src))
		if err != nil && !os.IsNotExist(err) {
			return err
		}
		if name == "tests.txt" {
			var lines []string
			for _, line := range strings.Split(string(b), "\n") {
				if strings.Contains(line, "--- PASS:") || strings.Contains(line, "FAIL") || strings.HasPrefix(line, "ok\t") {
					lines = append(lines, line)
				}
			}
			b = []byte(strings.Join(lines, "\n"))
		}
		if err = os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			return err
		}
	}
	return write(filepath.Join(dir, "gates.json"), assess(dir))
}

func Check(dir string) error {
	var stored packet
	data, e := os.ReadFile(filepath.Join(dir, "gates.json"))
	if e != nil {
		return e
	}
	if json.Unmarshal(data, &stored) != nil || hash(stored) != hash(assess(dir)) {
		return fmt.Errorf("invalid packet or changed evidence")
	}
	for _, g := range stored.Gates {
		fmt.Println(g.Verdict, g.Name)
		if g.SHA256 == "" {
			return fmt.Errorf("missing %s", g.File)
		}
	}
	return nil
}
