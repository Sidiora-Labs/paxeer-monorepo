package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func endpoint(name string) *url.URL {
	u, err := url.Parse(os.Getenv(name))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		os.Exit(2)
	}
	return u
}

func listen(name, port string, local bool) net.Listener {
	addr := os.Getenv(name)
	if addr == "" {
		addr = net.JoinHostPort(net.IPv4(127, 0, 0, 1).String(), port)
	}
	host, _, err := net.SplitHostPort(addr)
	if err != nil || (local && !net.ParseIP(host).IsLoopback()) {
		os.Exit(2)
	}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		os.Exit(2)
	}
	return ln
}

func main() {
	// Never allow transport diagnostics or HTTP server errors into the counter log.
	log.SetOutput(io.Discard)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	h := newHelper(endpoint("POOL_ADDRESS"), endpoint("ARCHIVE_ADDRESS"))
	front := listen("LISTEN_ADDRESS", "8547", false)
	local := listen("STATUS_ADDRESS", "8548", true)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /helper-status", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(h.stats())
	})
	proxy := &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 90 * time.Second, DisableGeneralOptionsHandler: true}
	status := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second}
	serve := func(s *http.Server, l net.Listener) {
		if err := s.Serve(l); err != http.ErrServerClosed {
			os.Exit(1)
		}
	}
	go serve(proxy, front)
	go serve(status, local)
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		select {
		case <-tick.C:
			b, _ := json.Marshal(h.stats())
			fmt.Fprintln(os.Stderr, string(b))
		case <-ctx.Done():
			// Leave the last 250 ms of the ten seconds for socket and process teardown.
			drain, cancel := context.WithTimeout(context.Background(), 9750*time.Millisecond)
			defer cancel()
			done := make(chan struct{})
			go func() { _ = status.Shutdown(drain); close(done) }()
			_ = proxy.Shutdown(drain)
			<-done
			return
		}
	}
}
