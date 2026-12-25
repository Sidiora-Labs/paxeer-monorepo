package store

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
)

// Visibility is immutable after startup. A coin may be supplied by token or pool.
type Visibility struct {
	Coins    map[string]bool
	Accounts map[string]bool
}

func (s *Store) PublicVisibility(ctx context.Context, raw string) (Visibility, error) {
	v, err := ParsePublicVisibility(raw)
	if err != nil || len(v.Coins) == 0 {
		return v, err
	}
	return s.resolvePublicVisibility(ctx, v)
}

// ParsePublicVisibility validates the configured exclusions without consulting
// the database. Socket-only runtimes use this path because their role cannot
// read the indexer canonical-creations view.
func ParsePublicVisibility(raw string) (Visibility, error) {
	var input struct{ Coins, Accounts []string }
	var v Visibility
	if strings.TrimSpace(raw) == "" {
		return v, nil
	}
	d := json.NewDecoder(strings.NewReader(raw))
	d.DisallowUnknownFields()
	if !json.Valid([]byte(raw)) || d.Decode(&input) != nil {
		return v, errors.New("invalid LAUNCHPAD_PUBLIC_EXCLUSIONS")
	}
	v.Coins = map[string]bool{}
	v.Accounts = map[string]bool{}
	for _, list := range []struct {
		values []string
		set    map[string]bool
	}{{input.Coins, v.Coins}, {input.Accounts, v.Accounts}} {
		for _, addr := range list.values {
			a, err := Address(strings.ToLower(strings.TrimSpace(addr)))
			if err != nil {
				return v, errors.New("invalid address in LAUNCHPAD_PUBLIC_EXCLUSIONS")
			}
			list.set[a] = true
		}
	}
	if len(v.Coins) == 0 {
		return v, nil
	}
	return v, nil
}

func (s *Store) resolvePublicVisibility(ctx context.Context, v Visibility) (Visibility, error) {
	keys := make([]string, 0, len(v.Coins))
	for k := range v.Coins {
		keys = append(keys, k)
	}
	rows, err := s.pool.Query(ctx, `SELECT pool,token FROM indexer.indexer_canonical_creations_v1 WHERE pool=ANY($1) OR token=ANY($1)`, keys)
	if err != nil {
		return v, err
	}
	defer rows.Close()
	for rows.Next() {
		var pool, token string
		if err := rows.Scan(&pool, &token); err != nil {
			return v, err
		}
		v.Coins[strings.ToLower(pool)] = true
		v.Coins[strings.ToLower(token)] = true
	}
	return v, rows.Err()
}

type visibilityKey struct{}

func WithVisibility(ctx context.Context, v Visibility) context.Context {
	return context.WithValue(ctx, visibilityKey{}, v)
}
func PublicVisibility(ctx context.Context) Visibility {
	v, _ := ctx.Value(visibilityKey{}).(Visibility)
	return v
}
