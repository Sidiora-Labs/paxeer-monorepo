package httpapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

type metadataFlight struct {
	done  chan struct{}
	token interfaces.Token
	err   error
}

// Resolve lets each caller stop waiting independently of the shared read.
func (s *CanonicalPoolMetadataSource) Resolve(ctx context.Context, pool string) (interfaces.Token, error) {
	if err := ctx.Err(); err != nil {
		return interfaces.Token{}, err
	}
	s.mu.Lock()
	if s.flights == nil {
		s.flights = make(map[string]*metadataFlight)
		s.tokens = make(map[string]interfaces.Token)
		s.lastLog = make(map[string]time.Time)
	}
	f := s.flights[pool]
	if f == nil {
		f = &metadataFlight{done: make(chan struct{})}
		s.flights[pool] = f
		go s.run(pool, f)
	}
	s.mu.Unlock()
	select {
	case <-ctx.Done():
		return interfaces.Token{}, ctx.Err()
	case <-f.done:
		return f.token, f.err
	}
}

func (s *CanonicalPoolMetadataSource) run(pool string, f *metadataFlight) {
	parent := s.Lifecycle
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithTimeout(parent, 8*time.Second)
	defer cancel()
	f.token, f.err = s.resolve(ctx, pool)
	if f.err != nil && !errors.Is(f.err, ErrUnknownPool) && parent.Err() == nil {
		s.logFailure(pool, f.err)
	}
	s.mu.Lock()
	delete(s.flights, pool)
	close(f.done)
	s.mu.Unlock()
}

func (s *CanonicalPoolMetadataSource) logFailure(pool string, err error) {
	s.mu.Lock()
	now := time.Now()
	if now.Sub(s.lastLog[pool]) < time.Minute {
		s.mu.Unlock()
		return
	}
	for p, last := range s.lastLog {
		if now.Sub(last) >= time.Minute {
			delete(s.lastLog, p)
		}
	}
	s.lastLog[pool] = now
	s.mu.Unlock()
	slog.Error("chart metadata resolution failed", "pool", pool, "err", err)
}

// Recheck the canonical creation on every request, including memory hits.
// Cache the original ABI bytes so restart uses exactly the same validation
// and metadata revision calculation. Bind the checksum to key and token.
func (s *CanonicalPoolMetadataSource) loadToken(ctx context.Context, pool string, fact creationFact, height int64, blockHash string) (interfaces.Token, error) {
	key := "charts:metadata:v1:125:" + pool + ":" + blockHash
	s.mu.Lock()
	token, ok := s.tokens[key]
	s.mu.Unlock()
	if ok && token.Address == fact.Token && *token.SourcePosition == fact.Position {
		return token, nil
	}

	checksum := func(raw []byte) []byte {
		sum := sha256.Sum256(append([]byte(key+fact.Token), raw...))
		return sum[:]
	}
	decode := func(raw []byte) (interfaces.Token, error) {
		t, err := decodeToken(pool, fact, blockHash, raw)
		if err == nil {
			s.mu.Lock()
			s.tokens[key] = t
			s.mu.Unlock()
		}
		return t, err
	}
	if s.Redis != nil {
		stored, err := s.Redis.Get(ctx, key).Bytes()
		if err == nil {
			if len(stored) > sha256.Size && len(stored) <= sha256.Size+24576 && bytes.Equal(stored[:sha256.Size], checksum(stored[sha256.Size:])) {
				if t, e := decode(stored[sha256.Size:]); e == nil {
					return t, nil
				}
			}
			s.Redis.Del(ctx, key)
		} else if !errors.Is(err, redis.Nil) {
			s.logFailure(pool, err)
		}
	}

	// Only the archive primary can serve creation state. Never redirect this
	// read to the pruned peer or cache an RPC failure as token data.
	msg := ethereum.CallMsg{Data: metadataInitCode(common.HexToAddress(fact.Token)), Gas: 3000000}
	values, err := s.Chain.CallAt(ctx, height, blockHash, []ethereum.CallMsg{msg})
	if err != nil && strings.Contains(strings.ToLower(err.Error()), "pruned") {
		select {
		case <-ctx.Done():
			return interfaces.Token{}, ctx.Err()
		case <-time.After(250 * time.Millisecond):
			values, err = s.Chain.CallAt(ctx, height, blockHash, []ethereum.CallMsg{msg})
		}
	}
	if err != nil {
		return interfaces.Token{}, fmt.Errorf("pinned token metadata unavailable: %w", err)
	}
	raw := values[0]
	token, err = decode(raw)
	if err == nil && s.Redis != nil {
		if e := s.Redis.Set(ctx, key, append(checksum(raw), raw...), 0).Err(); e != nil {
			s.logFailure(pool, e)
		}
	}
	return token, err
}

// Warm resolves one pool at a time. Retry only misses after each pass so
// one unavailable creation cannot starve the remainder of the catalog.
func (s *CanonicalPoolMetadataSource) Warm(ctx context.Context) {
	var pending []string
	for delay := time.Second; ctx.Err() == nil; delay = min(delay*2, time.Minute) {
		if pending == nil {
			rows, err := s.Pool.Query(ctx, "SELECT pool FROM indexer.indexer_canonical_creations_v1 ORDER BY pool")
			if err == nil {
				pending, err = pgx.CollectRows(rows, pgx.RowTo[string])
			}
			if err != nil {
				pending = nil
				slog.Warn("chart metadata catalog unavailable", "err", err)
			} else if len(pending) == 0 {
				return
			}
		}
		if pending != nil {
			retry := pending[:0]
			for _, pool := range pending {
				if ctx.Err() != nil {
					return
				}
				if _, err := s.Resolve(ctx, pool); err != nil && !errors.Is(err, ErrUnknownPool) {
					retry = append(retry, pool)
				}
			}
			if len(retry) == 0 {
				return
			}
			pending = retry
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}
