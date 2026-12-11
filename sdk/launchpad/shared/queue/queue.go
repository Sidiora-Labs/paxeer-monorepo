// Package queue wraps hibiken/asynq (Redis-backed) for the background job
// system, replacing the Node-specific BullMQ (D3/L12). Producers and consumers
// for a given queue move to Go together. Queue names come from the shared
// constants package.
package queue

import (
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/hibiken/asynq"
)

// DefaultConcurrency mirrors the TS BullMQ worker default.
const DefaultConcurrency = 5

// ParseRedisConn turns a redis:// URL into an asynq RedisConnOpt.
func ParseRedisConn(redisURL string) (asynq.RedisConnOpt, error) {
	opt, err := asynq.ParseRedisURI(redisURL)
	if err != nil {
		return nil, fmt.Errorf("queue: parse redis uri: %w", err)
	}
	return opt, nil
}

// NewClient builds an asynq client for enqueuing tasks.
func NewClient(redisURL string) (*asynq.Client, error) {
	opt, err := ParseRedisConn(redisURL)
	if err != nil {
		return nil, err
	}
	return asynq.NewClient(opt), nil
}

// NewInspector builds an asynq inspector (queue introspection / metrics).
func NewInspector(redisURL string) (*asynq.Inspector, error) {
	opt, err := ParseRedisConn(redisURL)
	if err != nil {
		return nil, err
	}
	return asynq.NewInspector(opt), nil
}

// ServerOptions configures NewServer.
type ServerOptions struct {
	// Concurrency caps in-flight tasks. Zero uses DefaultConcurrency.
	Concurrency int
	// Queues maps queue name -> priority weight. Empty uses the default queue.
	Queues map[string]int
}

// NewServer builds an asynq server (the worker) with bounded concurrency
// (backpressure, invariant i11).
func NewServer(redisURL string, opts ServerOptions) (*asynq.Server, error) {
	opt, err := ParseRedisConn(redisURL)
	if err != nil {
		return nil, err
	}
	concurrency := opts.Concurrency
	if concurrency <= 0 {
		concurrency = DefaultConcurrency
	}
	cfg := asynq.Config{Concurrency: concurrency}
	if len(opts.Queues) > 0 {
		cfg.Queues = opts.Queues
	}
	return asynq.NewServer(opt, cfg), nil
}

var recoverySchema = regexp.MustCompile(`^[a-z][a-z0-9_]{1,62}$`)
var recoveryRegion = regexp.MustCompile(`^[a-z][a-z0-9-]{1,62}$`)

func RenderEpochSQL(schema, template string) (string, error) {
	if !recoverySchema.MatchString(schema) || len(template) == 0 || len(template) > 1<<20 || !strings.Contains(template, "__SCHEMA__") {
		return "", errors.New("queue: invalid recovery SQL configuration")
	}
	return strings.ReplaceAll(template, "__SCHEMA__", pgx.Identifier{schema}.Sanitize()), nil
}

type EpochGuard struct {
	schema string
	epoch  int64
	region string
}

func NewEpochGuard(schema string, epoch int64, region string) (*EpochGuard, error) {
	if !recoverySchema.MatchString(schema) || epoch < 1 || !recoveryRegion.MatchString(region) {
		return nil, errors.New("queue: invalid recovery authority")
	}
	return &EpochGuard{schema: pgx.Identifier{schema}.Sanitize(), epoch: epoch, region: region}, nil
}

// ErrEpochRefused marks a guard the database refused (SQLSTATE 55000): the
// guard's restoration epoch or region is not the current authority.
var ErrEpochRefused = errors.New("queue: restoration epoch fence rejected")

// ErrGuardBusy marks a guard whose wait for the control table ended before the
// database answered: behind a cutover holding or waiting for the table lock,
// the wait ran into the lock timeout (55P03), the statement timeout (57014) or
// the context's deadline. The epoch was not checked; the transaction is
// aborted and the caller may retry it in a new one.
var ErrGuardBusy = errors.New("queue: restoration epoch guard busy")

// Assert checks the restoration epoch inside the caller's transaction. The
// guard holds ACCESS SHARE on the control table until tx ends: a cutover waits
// for it, and a guard that arrives during a cutover waits for the cutover and
// is then refused. That wait is bounded by the statement timeout the
// connection carries (and by ctx); a connection without one is bounded by ctx.
// A transaction that exposes no usable connection is bounded by
// unreadableGuardBound (and by ctx). A cutover bounds its own wait for the
// table lock to one second, which bounds the wait of a guard queued behind it.
//
// A refusal wraps ErrEpochRefused and a wait that ran out wraps ErrGuardBusy;
// both, like every other failure, keep the database or context error.
func (g *EpochGuard) Assert(ctx context.Context, tx pgx.Tx) error {
	if g == nil || g.schema == "" || g.epoch < 1 || ctx == nil || tx == nil {
		return errors.New("queue: recovery guard and existing transaction required")
	}
	bounded, cancel := ctx, context.CancelFunc(func() {})
	if limit, readable := statementTimeout(tx); !readable {
		bounded, cancel = context.WithTimeout(ctx, unreadableGuardBound)
	} else if limit > 0 {
		bounded, cancel = context.WithTimeout(ctx, limit)
	}
	defer cancel()
	_, err := tx.Exec(bounded, "SELECT "+g.schema+".assert_epoch($1,$2)", g.epoch, g.region)
	if err != nil {
		return guardFailure(bounded, err)
	}
	return nil
}

// guardFailure classifies a failed guard statement. Failures that are neither
// a refusal nor a wait that ran out keep the former refusal text.
func guardFailure(bounded context.Context, err error) error {
	var pgError *pgconn.PgError
	isPg := errors.As(err, &pgError)
	switch {
	case isPg && pgError.Code == "55000":
		return fmt.Errorf("%w: %w", ErrEpochRefused, err)
	case isPg && (pgError.Code == "55P03" || pgError.Code == "57014"),
		errors.Is(err, context.DeadlineExceeded), errors.Is(bounded.Err(), context.DeadlineExceeded):
		return fmt.Errorf("%w: %w", ErrGuardBusy, err)
	default:
		return fmt.Errorf("queue: restoration epoch fence rejected: %w", err)
	}
}

// unreadableGuardBound bounds the guard's wait when the transaction exposes no
// usable connection to read the statement timeout from; it is the fixed bound
// the guard used before it read that setting.
const unreadableGuardBound = 150 * time.Millisecond

// statementTimeout is the statement_timeout startup parameter of the
// transaction's connection, as the shared pool sets it; zero when absent,
// disabled or unparseable. readable is false when the transaction exposes no
// usable connection: Conn panics, returns nil, or returns a connection without
// a configuration.
func statementTimeout(tx pgx.Tx) (limit time.Duration, readable bool) {
	config := connConfig(tx)
	if config == nil {
		return 0, false
	}
	return parseStatementTimeout(config.RuntimeParams["statement_timeout"]), true
}

// connConfig is the configuration of the transaction's connection, or nil when
// the transaction exposes none. A pgx.Tx that is not backed by a connection
// may panic in Conn; that panic is contained here.
func connConfig(tx pgx.Tx) (config *pgx.ConnConfig) {
	defer func() {
		if recover() != nil {
			config = nil
		}
	}()
	conn := tx.Conn()
	if conn == nil {
		return nil
	}
	return conn.Config()
}

// parseStatementTimeout reads a PostgreSQL time setting the way the server
// does: an integer (decimal, 0x hexadecimal or 0 octal) or a fraction with an
// optional exponent, such as 1.5s or 0.5min, optionally followed by one of the
// units us, ms, s, min, h or d (a bare number is milliseconds), with spaces
// allowed around the unit. A fraction is rounded to whole milliseconds as the
// server rounds it. Zero means no bound: an empty, disabled, negative or
// unreadable value. Values above the server's INT_MAX millisecond cap read as
// that cap.
func parseStatementTimeout(value string) time.Duration {
	amount, rest, ok := parseSettingNumber(strings.TrimLeft(value, " \t\n\v\f\r"))
	if !ok {
		return 0
	}
	unit := strings.Trim(rest, " \t\n\v\f\r")
	if unit != "" {
		// Units from the largest down; a fraction of a unit is first rounded
		// to the next smaller unit, as the server does.
		units := []struct {
			name         string
			milliseconds float64
		}{{"d", 86400000}, {"h", 3600000}, {"min", 60000}, {"s", 1000}, {"ms", 1}, {"us", 1.0 / 1000}}
		found := false
		for i, u := range units {
			if u.name != unit {
				continue
			}
			amount *= u.milliseconds
			if i+1 < len(units) {
				amount = math.RoundToEven(amount/units[i+1].milliseconds) * units[i+1].milliseconds
			}
			found = true
			break
		}
		if !found {
			return 0
		}
	}
	amount = math.RoundToEven(amount)
	if math.IsNaN(amount) || amount <= 0 {
		return 0
	}
	// PostgreSQL caps the setting at INT_MAX milliseconds.
	if amount >= math.MaxInt32 {
		return time.Duration(math.MaxInt32) * time.Millisecond
	}
	return time.Duration(amount) * time.Millisecond
}

var (
	settingInteger = regexp.MustCompile(`^[+-]?(?:0[xX][0-9a-fA-F]+|0[0-7]*|[1-9][0-9]*)`)
	settingHexReal = regexp.MustCompile(`^[+-]?0[xX][0-9a-fA-F]+\.[0-9a-fA-F]*(?:[pP][+-]?[0-9]+)?`)
	settingReal    = regexp.MustCompile(`^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?`)
)

// parseSettingNumber reads the leading number of a setting as the server
// does: as an integer first (decimal, 0x hexadecimal or 0 octal), and as a
// fraction when what follows the integer starts with a point or an
// exponent or the integer does not fit. It returns the number, the text after
// it, and false when no number is readable.
func parseSettingNumber(value string) (float64, string, bool) {
	integer := settingInteger.FindString(value)
	rest := value[len(integer):]
	if !strings.HasPrefix(rest, ".") && !strings.HasPrefix(rest, "e") && !strings.HasPrefix(rest, "E") {
		if integer == "" {
			return 0, "", false
		}
		digits, base := strings.TrimLeft(integer, "+-"), 10
		if len(digits) > 2 && (digits[1] == 'x' || digits[1] == 'X') {
			digits, base = digits[2:], 16
		} else if len(digits) > 1 && digits[0] == '0' {
			base = 8
		}
		amount, err := strconv.ParseInt(digits, base, 64)
		if err == nil {
			if strings.HasPrefix(integer, "-") {
				amount = -amount
			}
			return float64(amount), rest, true
		}
		if base != 10 || !errors.Is(err, strconv.ErrRange) {
			return 0, "", false
		}
	}
	real, parsed := settingReal.FindString(value), ""
	if hex := settingHexReal.FindString(value); hex != "" {
		// A hexadecimal fraction such as 0x1.8 (1.5); the parser needs an exponent.
		real, parsed = hex, hex
		if !strings.ContainsAny(hex, "pP") {
			parsed += "p0"
		}
	} else if real == "" {
		return 0, "", false
	} else {
		parsed = real
	}
	amount, err := strconv.ParseFloat(parsed, 64)
	if err != nil {
		return 0, "", false
	}
	return amount, value[len(real):], true
}
