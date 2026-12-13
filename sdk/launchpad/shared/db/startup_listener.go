package db

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"sync/atomic"
	"time"
)

// StartupListener keeps the public port bound across the transition from
// health-only startup to the service's normal HTTP server.
type StartupListener struct {
	net.Listener
	probe *http.Server
	cause atomic.Value
}

type startupKey struct{}

func ListenStartup(ctx context.Context, address string) (context.Context, *StartupListener, error) {
	addr, err := net.ResolveTCPAddr("tcp", address)
	if err != nil {
		return ctx, nil, err
	}
	listener, err := net.ListenTCP("tcp", addr)
	if err != nil {
		return ctx, nil, err
	}
	// Serve owns and closes its listener. Give the probe a duplicate so that
	// the application can take over without racing a second bind.
	file, err := listener.File()
	if err != nil {
		listener.Close()
		return ctx, nil, err
	}
	defer file.Close()
	probeListener, err := net.FileListener(file)
	if err != nil {
		listener.Close()
		return ctx, nil, err
	}
	s := &StartupListener{Listener: listener}
	s.cause.Store("service initializing")
	mux := http.NewServeMux()
	mux.HandleFunc("/health/ready", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, s.cause.Load().(string), http.StatusServiceUnavailable)
	})
	mux.HandleFunc("/health/live", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	s.probe = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = s.probe.Serve(probeListener) }()
	return context.WithValue(ctx, startupKey{}, s), s, nil
}

// StartupProgress only receives fixed operation names and SQLSTATEs.
func StartupProgress(ctx context.Context, statement, state string) {
	if s, _ := ctx.Value(startupKey{}).(*StartupListener); s != nil {
		s.cause.Store(fmt.Sprintf("database startup waiting for %s (SQLSTATE %s)", statement, state))
	}
}

func (s *StartupListener) Serve(server *http.Server) error {
	_ = s.probe.Close()
	return server.Serve(s.Listener)
}
func (s *StartupListener) Close() error {
	_ = s.probe.Close()
	return s.Listener.Close()
}
