package main

import (
	"context"
	"database/sql"
	"encoding/hex"
	"errors"
	"log"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

type config struct {
	api, metadata, port string
	db                  *pgx.ConnConfig
	interval            time.Duration
	deny                map[string]bool
	dry                 bool
}

func address(s string) string {
	if len(s) != 42 || !strings.HasPrefix(s, "0x") || s[2:] == strings.Repeat("0", 40) {
		return ""
	}
	if _, err := hex.DecodeString(s[2:]); err != nil {
		return ""
	}
	return strings.ToLower(s)
}

func settings() (config, error) {
	c := config{
		api:      strings.TrimRight(os.Getenv("API_URL"), "/"),
		metadata: strings.TrimRight(os.Getenv("METADATA_URL"), "/"),
		port:     "8080", interval: time.Minute, deny: map[string]bool{}, dry: true,
	}
	if c.metadata == "" {
		c.metadata = c.api
	}
	for _, base := range []string{c.api, c.metadata} {
		u, err := url.Parse(base)
		if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return c, errors.New("invalid API_URL or METADATA_URL")
		}
		local := u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback()
		if u.Scheme != "https" && !(u.Scheme == "http" && local) {
			return c, errors.New("invalid API_URL or METADATA_URL")
		}
	}
	if v := os.Getenv("INTERVAL"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil || d < time.Second || d > 24*time.Hour {
			return c, errors.New("invalid INTERVAL")
		}
		c.interval = d
	}
	if v := os.Getenv("PORT"); v != "" {
		p, err := strconv.ParseUint(v, 10, 16)
		if err != nil || p == 0 {
			return c, errors.New("invalid PORT")
		}
		c.port = v
	}
	if v := os.Getenv("DRY_RUN"); v != "" {
		dry, err := strconv.ParseBool(v)
		if err != nil {
			return c, errors.New("invalid DRY_RUN")
		}
		c.dry = dry
	}
	if v := os.Getenv("DENY_LIST"); v != "" {
		for _, entry := range strings.Split(v, ",") {
			a := address(strings.TrimSpace(entry))
			if a == "" {
				return c, errors.New("invalid DENY_LIST")
			}
			c.deny[a] = true
		}
	}
	if !c.dry && len(c.deny) == 0 {
		return c, errors.New("DENY_LIST required for writes")
	}
	dsn := os.Getenv("EXPLORER_DATABASE_URL")
	db, err := pgx.ParseConfig(dsn)
	if dsn == "" || err != nil {
		return c, errors.New("invalid EXPLORER_DATABASE_URL")
	}
	db.RuntimeParams["statement_timeout"] = "2000"
	db.RuntimeParams["lock_timeout"] = "150"
	db.ConnectTimeout = 4 * time.Second
	c.db = db
	return c, nil
}

func database(cfg *pgx.ConnConfig) *sql.DB {
	db := stdlib.OpenDB(*cfg)
	db.SetMaxOpenConns(1)
	return db
}

type link struct {
	config
	db   *sql.DB
	last atomic.Pointer[time.Time]
	held map[string]reading // owned by the serial cycle loop
}

type counts struct {
	Read, Found, Changed                                                           int
	FiatValue, CirculatingMarketCap, Volume24h, IconURL, Name, Symbol              int
	Denied, Uncatalogued, Missing, Invalid, JumpHeld, JumpWritten, Unchanged, Busy int
}

func (l *link) health(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if last := l.last.Load(); last == nil || time.Since(*last) > 5*l.interval {
		http.Error(w, "not ready", 503)
		return
	}
	w.WriteHeader(200)
}

func (l *link) cycle(ctx context.Context) (counts, error) {
	var n counts
	ctx, cancel := context.WithTimeout(ctx, l.interval)
	defer cancel()
	previous := l.held
	l.held = make(map[string]reading)
	rows, err := l.snapshot(ctx, &n)
	if err != nil {
		return n, err
	}
	if len(rows) == 0 && n.Read > n.Denied {
		return n, errData
	}
	if len(rows) == 0 {
		if err = l.db.PingContext(ctx); err != nil {
			return n, errDB
		}
	}
	if err = l.apply(ctx, rows, previous, &n); err != nil {
		return n, err
	}
	now := time.Now()
	l.last.Store(&now)
	return n, nil
}

func (l *link) run(ctx context.Context) {
	delay := l.interval
	for ctx.Err() == nil {
		start := time.Now()
		n, err := l.cycle(ctx)
		delay = min(delay*2, 8*l.interval)
		if err == nil || err == errBusy {
			delay = l.interval
		}
		elapsed := time.Since(start)
		wait := max(delay-elapsed, l.interval/10)
		slog.Info("cycle", "dry_run", l.dry, "counts", n, "error", err, "elapsed_ms", elapsed.Milliseconds(), "next_ms", wait.Milliseconds())
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

func main() {
	c, err := settings()
	if err != nil {
		log.Fatal(err)
	}
	l := &link{config: c, db: database(c.db)}
	defer l.db.Close()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", l.health)
	srv := &http.Server{Addr: ":" + c.port, Handler: mux, ReadHeaderTimeout: 3 * time.Second, WriteTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second}
	ln, err := net.Listen("tcp", srv.Addr)
	if err != nil {
		log.Fatal(err)
	}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Print("health server stopped")
			cancel()
		}
	}()
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	l.run(ctx)
	srv.Close()
}
