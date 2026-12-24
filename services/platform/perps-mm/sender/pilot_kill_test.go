package sender

// The manager's kill table for the journal. serve runs in a child process that can end itself with SIGKILL at a
// named place of a journal write; the node, its records and a copy of what a power cut would leave stay here.
// Every printed number is read from the node's records or from a file. One row a process: KILL_ROW=kind,point,mode.
import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common"
)

func killRead(path string) (j pilotJournal, ok bool) {
	b, err := os.ReadFile(path)
	return j, err == nil && json.Unmarshal(b, &j) == nil
}

// killDisk stands between the pilot and its disk. durable/journal.json is what a power cut leaves: the bytes that
// were synced, renamed, and whose folder was synced after that rename.
type killDisk struct {
	mu        sync.Mutex
	dir       string
	synced    map[string][]byte
	known     map[common.Hash]bool // hashes of earlier intents
	window    map[common.Hash]bool // the last intent of the wanted kind, once armed
	intents   map[string]bool      // files that carry a new intent of the wanted kind
	settled   map[string]bool      // files in which every attempt of the window has its block
	renamed   []byte
	renamedOf string
	seq, kept int
	held      int
	syncs     int
}

// killDelay is a number of ms for every write, or "live": the live disk of 2026-12-23, mostly fast, a write of 1 s or
// more in about one of eight, the longest 3.6 s.
func killDelay(kind string, n int) time.Duration {
	ms, _ := strconv.Atoi(kind)
	if kind == "live" {
		ms = []int{20, 20, 1200, 20, 20, 20, 20, 20, 20, 20, 3600, 20, 20, 20, 20, 20}[n%16]
	}
	return time.Duration(ms) * time.Millisecond
}

func (d *killDisk) armed() bool { _, err := os.Stat(os.Getenv("KILL_ARM")); return err == nil }

func (d *killDisk) die(point string) {
	if os.Getenv("KILL_AT") != point {
		return
	}
	_ = os.WriteFile(filepath.Join(d.dir, "killed"), []byte(fmt.Sprintf("%s held=%d", point, d.held)), 0600)
	_ = syscall.Kill(os.Getpid(), syscall.SIGKILL)
	select {}
}

func (d *killDisk) sync(f *os.File) error {
	b, _ := os.ReadFile(f.Name())
	var j pilotJournal
	_ = json.Unmarshal(b, &j)
	d.mu.Lock()
	fresh, wanted := map[common.Hash]bool{}, false
	for _, a := range j.Attempts {
		if a.Block == 0 && !d.known[a.Hash] {
			fresh[a.Hash] = true
			kind := "cancel"
			if a.Intent.Request.Method == Place {
				kind = "place"
			}
			wanted = wanted || kind == os.Getenv("KILL_KIND")
		}
		d.known[a.Hash] = true
	}
	if wanted && d.armed() {
		d.intents[f.Name()] = true
		if d.window == nil {
			d.window = map[common.Hash]bool{}
		}
		for h := range fresh {
			d.window[h] = true
		}
	}
	if len(d.window) > 0 && !wanted {
		done := 0
		for _, a := range j.Attempts {
			if d.window[a.Hash] && a.Block != 0 {
				done++
			}
		}
		if done == len(d.window) {
			d.settled[f.Name()] = true
		}
	}
	intent, settled := d.intents[f.Name()], d.settled[f.Name()]
	if intent {
		d.die("a-before-sync")
	}
	if settled {
		d.die("f-receipts-unsaved")
	}
	d.syncs++
	n := d.syncs
	hold := len(fresh) == 0 && strings.HasPrefix(os.Getenv("KILL_AT"), "h") && d.armed()
	if hold {
		d.held++
	}
	d.mu.Unlock()
	if d.armed() {
		time.Sleep(killDelay(os.Getenv("KILL_DELAY"), n))
	}
	if hold {
		time.Sleep(3 * time.Second)
	}
	err := f.Sync()
	d.mu.Lock()
	defer d.mu.Unlock()
	if hold {
		d.held--
	}
	if err == nil {
		d.synced[f.Name()] = b
	}
	return err
}

func (d *killDisk) rename(from, to string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.intents[from] {
		d.die("b-before-rename")
	}
	b, ok := d.synced[from]
	if !ok {
		b = []byte("renamed without a sync")
	}
	if err := os.Rename(from, to); err != nil {
		return err
	}
	d.seq++
	d.renamed, d.renamedOf = b, from
	return nil
}

func (d *killDisk) folder(f *os.File) error {
	d.mu.Lock()
	b, of, seq := d.renamed, d.renamedOf, d.seq
	if d.intents[of] {
		d.die("r-before-folder-sync")
	}
	d.mu.Unlock()
	err := f.Sync()
	d.mu.Lock()
	defer d.mu.Unlock()
	if err == nil && b != nil && seq > d.kept {
		tmp := filepath.Join(d.dir, "next")
		_ = os.WriteFile(tmp, b, 0600)
		_ = os.Rename(tmp, filepath.Join(d.dir, "journal.json"))
		d.kept = seq
	}
	if d.intents[of] {
		d.die("c-after-folder-sync")
		d.die("h-older-write-held")
		if os.Getenv("KILL_AT") == "h2-older-write-ended" {
			go func() { time.Sleep(3500 * time.Millisecond); d.mu.Lock(); d.die("h2-older-write-ended") }()
		}
	}
	if d.settled[of] {
		d.die("g-receipts-saved")
	}
	return err
}

func TestKillChild(t *testing.T) {
	path := os.Getenv("KILL_CFG")
	if path == "" {
		t.Skip("the child of TestKillRow")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var cfg PilotConfig
	if err = json.Unmarshal(b, &cfg); err != nil {
		t.Fatal(err)
	}
	d := &killDisk{dir: os.Getenv("KILL_DURABLE"), synced: map[string][]byte{}, known: map[common.Hash]bool{}, intents: map[string]bool{}, settled: map[string]bool{}}
	if j, ok := killRead(filepath.Join(cfg.Directory, "journal.json")); ok {
		for _, a := range j.Attempts {
			d.known[a.Hash] = true
		}
	}
	pilotJournalSync, pilotJournalRename, pilotJournalDirSync = d.sync, d.rename, d.folder
	_, err = RunPilot(context.Background(), cfg, "serve")
	fmt.Println("child ended", err)
}

type killRun struct {
	*joinRun
	durable, cfgPath, arm string
	vmu                   sync.Mutex
	sends, violations     int
	hashes                map[uint64]map[string]string // nonce, hash, kind
}

func killNew(t *testing.T, configure func(*joinRun)) *killRun {
	r := &killRun{joinRun: joinNew(t, configure), hashes: map[uint64]map[string]string{}}
	r.durable, r.arm = t.TempDir(), filepath.Join(t.TempDir(), "arm")
	r.cfgPath = filepath.Join(t.TempDir(), "cfg")
	b, _ := json.Marshal(r.cfg)
	if err := os.WriteFile(r.cfgPath, b, 0600); err != nil {
		t.Fatal(err)
	}
	r.copy(r.dir, r.durable)
	return r
}

func (r *killRun) copy(from, to string) {
	b, err := os.ReadFile(filepath.Join(from, "journal.json"))
	if err == nil {
		err = os.WriteFile(filepath.Join(to, "journal.json"), b, 0600)
	}
	if err != nil {
		r.t.Fatal(err)
	}
}

func (r *killRun) child(env ...string) (*exec.Cmd, chan struct{}) {
	x := exec.Command(os.Args[0], "-test.run", "^TestKillChild$", "-test.v")
	x.Env = append(append(os.Environ(), "KILL_CFG="+r.cfgPath, "KILL_DURABLE="+r.durable, "KILL_ARM="+r.arm), env...)
	x.Stdout, x.Stderr = r.out, r.out
	if err := x.Start(); err != nil {
		r.t.Fatal(err)
	}
	gone := make(chan struct{})
	go func() { _ = x.Wait(); close(gone) }()
	r.t.Cleanup(func() { _ = x.Process.Kill(); <-gone })
	return x, gone
}

// check holds the rule at every transaction handed to the node: a power cut now would leave its intent.
func (r *killRun) check(k joinCall) {
	if k.Kind == "" {
		return
	}
	j, ok := killRead(filepath.Join(r.durable, "journal.json"))
	found := false
	for _, a := range j.Attempts {
		found = found || a.Hash.Hex() == k.Hash
	}
	r.vmu.Lock()
	defer r.vmu.Unlock()
	r.sends++
	if !ok || !found {
		r.violations++
		fmt.Printf("VIOLATION %s nonce=%d readable=%t\n", k.Kind, k.Nonce, ok)
	}
	if r.hashes[k.Nonce] == nil {
		r.hashes[k.Nonce] = map[string]string{}
	}
	r.hashes[k.Nonce][k.Hash] = k.Kind
}

// took says whether the node has accepted the transaction.
func (r *killRun) took(hash string) bool {
	r.n.mu.Lock()
	defer r.n.mu.Unlock()
	return r.n.txs[common.HexToHash(hash)] != nil
}

// uncancelled reads the chain, not the book: every placement with a receipt whose order is gone must have a cancel of
// its own client id in a block after the placement and not after the order's deadline. The node gives a cancel of an
// expired order a good receipt too, so the block's time decides. An order that merely ran out is counted here.
func (r *killRun) uncancelled() (missing, cancelled int) {
	resting := r.resting()
	r.n.mu.Lock()
	defer r.n.mu.Unlock()
	type order struct{ block, deadline uint64 }
	placed, cancels := map[Client]order{}, map[Client][]uint64{}
	for h, tx := range r.n.txs {
		rr := r.n.receipts[h]
		if rr == nil || rr.Status != 1 {
			continue
		}
		_, arg, _ := c.Venue.DecodeCall(tx.Data())
		switch x := arg.(type) {
		case c.PlaceOrderArgs:
			placed[Client(x.P.Cloid)] = order{rr.BlockNumber.Uint64(), x.P.Deadline}
		case c.CancelByCloidArgs:
			cancels[Client(x.Cloid)] = append(cancels[Client(x.Cloid)], rr.BlockNumber.Uint64())
		}
	}
	for id, o := range placed {
		if _, on := resting[id]; on {
			continue
		}
		ok := false
		for _, b := range cancels[id] {
			at := r.n.started.Add(time.Duration(b-1) * 200 * time.Millisecond).Unix()
			ok = ok || b >= o.block && uint64(at) <= o.deadline
		}
		if ok {
			cancelled++
		} else {
			missing++
		}
	}
	return
}

// placed lists the client ids of every placement the node accepted, with the number of transactions for each.
func (r *killRun) placed() map[Client]int {
	r.n.mu.Lock()
	defer r.n.mu.Unlock()
	v := map[Client]int{}
	for _, tx := range r.n.txs {
		if _, arg, _ := c.Venue.DecodeCall(tx.Data()); arg != nil {
			if x, ok := arg.(c.PlaceOrderArgs); ok {
				v[Client(x.P.Cloid)]++
			}
		}
	}
	return v
}

func TestKillRow(t *testing.T) {
	joinNeeds(t)
	row := strings.Split(os.Getenv("KILL_ROW"), ",")
	if len(row) != 3 {
		t.Skip("KILL_ROW=place|cancel,POINT,files|cut")
	}
	kind, point, mode := row[0], row[1], row[2]
	r := killNew(t, func(r *joinRun) { r.n.miningDelay = 500 * time.Millisecond })
	r.setHook(func(k joinCall) joinAct { r.check(k); return joinAct{} })
	one, gone := r.child("KILL_KIND="+kind, "KILL_AT="+point)
	r.six()
	at := r.seen()
	event := ""
	if n := map[string]int{"d-first-send": 1, "e-last-send": 2}[point]; n > 0 {
		seen := 0
		var mu sync.Mutex
		r.setHook(func(k joinCall) joinAct {
			r.check(k)
			mu.Lock()
			defer mu.Unlock()
			if k.Kind != kind {
				return joinAct{}
			}
			if seen++; seen != n {
				return joinAct{}
			}
			go func() {
				for !r.took(k.Hash) {
					time.Sleep(5 * time.Millisecond)
				}
				r.vmu.Lock()
				event = fmt.Sprintf("%s nonce=%d", point, k.Nonce)
				r.vmu.Unlock()
				_ = one.Process.Kill()
			}()
			return joinAct{After: 5 * time.Second} // the pilot never sees the answer
		})
	}
	if err := os.WriteFile(r.arm, nil, 0600); err != nil {
		t.Fatal(err)
	}
	select {
	case <-gone:
	case <-time.After(110 * time.Second):
	}
	if b, err := os.ReadFile(filepath.Join(r.durable, "killed")); err == nil {
		event = string(b)
	}
	r.vmu.Lock()
	killed := event
	r.vmu.Unlock()
	r.setHook(func(k joinCall) joinAct { r.check(k); return joinAct{} })
	halts := r.count("halt=")
	if killed == "" {
		fmt.Printf("ROW %s good=false kill=NEVER halts=%d\n", os.Getenv("KILL_ROW"), halts)
		t.Fatal("the kill did not happen")
	}
	// Orders the node took that the pilot would not know after the restart.
	if mode == "cut" {
		r.copy(r.durable, r.dir)
	} else {
		r.copy(r.dir, r.durable) // only the process died: what it had renamed is there
	}
	j, _ := killRead(filepath.Join(r.dir, "journal.json"))
	lost := 0
	for id := range r.placed() {
		if !j.Owned[id.String()] {
			lost++
		}
	}
	began := time.Now()
	two, gone2 := r.child("KILL_KIND=", "KILL_AT=")
	end, zero := "neither", false
	for time.Since(began) < 40*time.Second && end == "neither" {
		time.Sleep(20 * time.Millisecond)
		n := len(r.resting())
		zero = zero || n == 0
		select {
		case <-gone2:
			end = "ended"
		default:
			if zero && n == 6 {
				end = "six"
			}
		}
	}
	took := time.Since(began)
	if r.count("halt=") > halts {
		end += "+halt"
	}
	time.Sleep(300 * time.Millisecond)
	j, _ = killRead(filepath.Join(r.dir, "journal.json"))
	missing := 0
	for id := range r.resting() {
		if !j.Owned[id.String()] {
			missing++
		}
	}
	open := len(r.resting())
	_ = os.WriteFile(filepath.Join(r.dir, "stop"), nil, 0600)
	select {
	case <-gone2:
	case <-time.After(20 * time.Second):
		_ = two.Process.Kill()
		end += "+nostop"
	}
	left := len(r.resting())
	ran, cancelled := r.uncancelled()
	twice, forked := 0, 0
	for _, n := range r.placed() {
		if n > 1 {
			twice++
		}
	}
	r.vmu.Lock()
	defer r.vmu.Unlock()
	for _, h := range r.hashes {
		// A cancel may take the nonce of a placement that never arrived; nothing else may share one.
		kinds := map[string]int{}
		for _, kind := range h {
			kinds[kind]++
		}
		if kinds["place"] > 1 || kinds["cancel"] > 1 {
			forked++
		}
	}
	accepted := 0
	for _, k := range joinSent(r.since(at), "") {
		if r.took(k.Hash) {
			accepted++
		}
	}
	good := accepted > 0 && lost == 0 && missing == 0 && twice == 0 && forked == 0 && r.violations == 0 && left == 0 && ran == 0 && !strings.Contains(end, "nostop")
	fmt.Printf("ROW %s good=%t kill=[%s] end=%s s=%.1f sends=%d accepted=%d open=%d lost_at_kill=%d missing=%d twice=%d two_hashes=%d violations=%d left_after_stop=%d cancelled=%d gone_without_cancel=%d\n", os.Getenv("KILL_ROW"), good, killed, end, took.Seconds(), r.sends, accepted, open, lost, missing, twice, forked, r.violations, left, cancelled, ran)
	if !good || strings.HasPrefix(end, "ended") || strings.HasPrefix(end, "neither") {
		lines := strings.Split(r.text(), "\n")
		fmt.Println(strings.Join(lines[max(0, len(lines)-14):], "\n"))
	}
}

// KILL_SLOW is the time of every journal file's sync, from the moment the book is full.
func TestKillSlow(t *testing.T) {
	joinNeeds(t)
	ms := os.Getenv("KILL_SLOW")
	if ms == "" {
		t.Skip("KILL_SLOW=0|1000|3000|live")
	}
	r := killNew(t, func(r *joinRun) { r.n.readLatency = 300 * time.Millisecond })
	r.setHook(func(k joinCall) joinAct { r.check(k); return joinAct{} })
	two, gone := r.child("KILL_KIND=", "KILL_AT=", "KILL_DELAY="+ms)
	r.until("six orders", 60*time.Second, func() bool { return len(r.resting()) == 6 })
	skip := len(r.text())
	if err := os.WriteFile(r.arm, nil, 0600); err != nil {
		t.Fatal(err)
	}
	samples, six, four := 0, 0, 0
	for end := time.Now().Add(75 * time.Second); time.Now().Before(end); time.Sleep(100 * time.Millisecond) {
		n := len(r.resting())
		samples++
		if n == 6 {
			six++
		}
		if n >= 4 {
			four++
		}
	}
	text := r.text()[skip:]
	stopAt := time.Now()
	_ = os.WriteFile(filepath.Join(r.dir, "stop"), nil, 0600)
	select {
	case <-gone:
	case <-time.After(30 * time.Second):
		_ = two.Process.Kill()
	}
	stop := time.Since(stopAt)
	var idle, sent, idleWrite, sentWrite []int
	step := map[string]int64{}
	for _, l := range strings.Split(text, "\n") {
		v := joinFields(l)
		if _, ok := v["step_ms"]; ok {
			step = v
		}
		if n, ok := v["sent"]; ok && strings.Contains(l, "phases") && len(step) > 0 {
			if n == 0 {
				idle, idleWrite = append(idle, int(step["step_ms"])), append(idleWrite, int(step["write_ms"]))
			} else {
				sent, sentWrite = append(sent, int(step["step_ms"])), append(sentWrite, int(step["write_ms"]))
			}
			step = map[string]int64{}
		}
	}
	mid := func(v []int) string {
		if len(v) == 0 {
			return "-"
		}
		sort.Ints(v)
		return fmt.Sprintf("%d/%d", v[len(v)/2], v[len(v)-1])
	}
	r.vmu.Lock()
	defer r.vmu.Unlock()
	fmt.Printf("SLOW ms=%s idle_n=%d idle_step=%s idle_write=%s sent_n=%d sent_step=%s sent_write=%s sends=%d violations=%d halts=%d six=%.1f%% four+=%.1f%% stop_s=%.1f left=%d\n", ms, len(idle), mid(idle), mid(idleWrite), len(sent), mid(sent), mid(sentWrite), r.sends, r.violations, strings.Count(text, "halt="), 100*float64(six)/float64(samples), 100*float64(four)/float64(samples), stop.Seconds(), len(r.resting()))
}
