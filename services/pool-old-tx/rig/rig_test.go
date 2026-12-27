// Package rig exercises the executable between independent loopback stand-ins.
package rig

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

const (
	receipt     = "eth_getTransactionReceipt"
	transaction = "eth_getTransactionByHash"
	null        = ` {"jsonrpc":"2.0","id":1, "result" : null} `
	found       = `{"jsonrpc":"2.0","id":1,"result":{"blockNumber":"0x1234"}}`
	ordinary    = `{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}`
	send        = `{"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x00"]}`
)

func call(method string, n int, id string) string {
	return fmt.Sprintf(`{"jsonrpc":"2.0","id":%s,"method":"%s","params":["0x%064x"]}`, id, method, n)
}

var race bool
var binary string

func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp(os.Getenv("LPW_OUT"), "pool-rig-")
	if err != nil {
		panic("cannot create rig directory")
	}
	binary = filepath.Join(dir, "helper")
	args := []string{"build", "-o", binary}
	if race {
		args = append(args, "-race")
	}
	build := exec.Command("go", append(args, "..")...)
	if !race {
		build.Env = append(os.Environ(), "CGO_ENABLED=0")
	}
	build.Stderr = os.Stderr
	if build.Run() != nil {
		os.Exit(1)
	}
	os.Exit(m.Run())
}

type node struct {
	*httptest.Server
	calls   atomic.Int64
	handler atomic.Pointer[http.HandlerFunc]
}

func standIn(t *testing.T, configure func(*http.Server)) *node {
	n := new(node)
	n.reply(0, 200, null)
	n.Server = httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n.calls.Add(1)
		(*n.handler.Load())(w, r)
	}))
	if configure != nil {
		configure(n.Config)
	}
	n.Start()
	t.Cleanup(n.Close)
	return n
}

func (n *node) handle(f http.HandlerFunc) { n.handler.Store(&f) }
func (n *node) reply(delay time.Duration, code int, body string) {
	n.handle(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		if delay > 0 {
			select {
			case <-time.After(delay):
			case <-r.Context().Done():
				return
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Add("X-Pool", "first")
		w.Header().Add("X-Pool", "second")
		w.WriteHeader(code)
		_, _ = io.WriteString(w, body)
	})
}

type rig struct {
	pool, archive *node
	url, status   string
	client        *http.Client
	cmd           *exec.Cmd
	log           bytes.Buffer
	stopping      bool
	expectMinute  bool
}

func reserve(t *testing.T) net.Listener {
	l, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal("loopback listen failed")
	}
	return l
}

func start(t *testing.T) *rig {
	return startWithPool(t, nil)
}

func startWithPool(t *testing.T, configure func(*http.Server)) *rig {
	s := &rig{pool: standIn(t, configure), archive: standIn(t, nil), cmd: exec.Command(binary)}
	tr := &http.Transport{DisableCompression: true, MaxIdleConnsPerHost: 32}
	s.client = &http.Client{Timeout: 15 * time.Second, Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	t.Cleanup(tr.CloseIdleConnections)
	public, status := reserve(t), reserve(t)
	front, local := public.Addr().String(), status.Addr().String()
	s.url = "http://" + front
	s.status = "http://" + local + "/helper-status"
	s.cmd.Env = []string{"LISTEN_ADDRESS=" + front, "STATUS_ADDRESS=" + local, "POOL_ADDRESS=" + s.pool.URL, "ARCHIVE_ADDRESS=" + s.archive.URL, "GORACE=atexit_sleep_ms=0"}
	s.cmd.Stderr = &s.log
	s.cmd.Stdout = &s.log
	public.Close()
	status.Close()
	if s.cmd.Start() != nil {
		t.Fatal("could not start helper")
	}
	t.Cleanup(func() {
		if !s.stopping {
			s.term(t)
		}
		if s.cmd.Wait() != nil {
			t.Error("helper exited unsuccessfully or detected a race")
		}
		lines := strings.Fields(s.log.String())
		if s.expectMinute && len(lines) != 1 {
			t.Error("expected one minute of counters")
		}
		for _, line := range lines {
			var counts map[string]uint64
			if json.Unmarshal([]byte(line), &counts) != nil || len(counts) != 9 {
				t.Error("unexpected helper log")
				break
			}
			if s.expectMinute && (counts["archive_asked"] != 3 || counts["failed"] != 3 || counts["foreign"] != 1) {
				t.Error("minute counters disagree with archive history")
			}
		}
	})
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); {
		resp, err := s.client.Get(s.status)
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == 200 {
				return s
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("status listener failed to start")
	return nil
}

// Signal only our own direct child after checking the live parent relationship.
func (s *rig) term(t *testing.T) {
	t.Helper()
	p := s.cmd.Process
	data, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", p.Pid))
	fields := strings.Fields(string(data))
	if err != nil || len(fields) < 4 || fields[3] != strconv.Itoa(os.Getpid()) {
		t.Fatal("could not verify helper parent")
	}
	s.stopping = true
	if p.Signal(syscall.SIGTERM) != nil {
		t.Fatal("SIGTERM failed")
	}
}

func (s *rig) counts(t *testing.T) map[string]uint64 {
	t.Helper()
	r, err := s.client.Get(s.status)
	if err != nil {
		t.Fatal("status unavailable")
	}
	defer r.Body.Close()
	var counts map[string]uint64
	if json.NewDecoder(r.Body).Decode(&counts) != nil || len(counts) != 9 {
		t.Fatal("invalid counters")
	}
	return counts
}

func (s *rig) post(url, body string) (string, int) {
	resp, err := s.client.Post(url, "application/json", strings.NewReader(body))
	if err != nil {
		return "", 0
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", 0
	}
	return string(b), resp.StatusCode
}

func (s *rig) check(t *testing.T, body, want string) {
	t.Helper()
	got, code := s.post(s.url, body)
	if code != 200 || got != want {
		t.Errorf("wrong response (status %d, %d bytes, expected %d bytes)", code, len(got), len(want))
	}
}

func (s *rig) calls(t *testing.T, pool, archive int64) {
	t.Helper()
	if p, a := s.pool.calls.Load(), s.archive.calls.Load(); p != pool || a != archive {
		t.Errorf("pool %d want %d, archive %d want %d", p, pool, a, archive)
	}
}
