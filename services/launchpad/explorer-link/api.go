package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	metadata "github.com/Sidiora-Technologies/KindleLaunch/media/metadata/pkg/types"
	v2 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
)

var client = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var errAPI = errors.New("api unavailable")
var errData = errors.New("invalid api response")

func request(ctx context.Context, endpoint string, body *v2.StatsBatchRequest, out any) error {
	method := http.MethodGet
	var data []byte
	if body != nil {
		method = http.MethodPost
		data, _ = json.Marshal(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, bytes.NewReader(data))
	if err != nil {
		return errAPI
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := client.Do(req)
	if err != nil {
		return errAPI
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errAPI
	}
	const limit = 4 << 20
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(raw) > limit || json.Unmarshal(raw, out) != nil {
		return errData
	}
	return nil
}

func unsafeSource(quality string, w *v2.Watermark) bool {
	return quality == "quarantined" || (w != nil && (w.Integrity == "quarantined" || w.ChainId != "125"))
}

type listing struct {
	token, pool string
	meta        *metadata.PublicMetadata
}

func (l *link) listings(ctx context.Context, n *counts) ([]listing, error) {
	var result []listing
	cursors := map[string]bool{}
	seen := map[string]bool{}
	query := url.Values{"sort": {"new"}, "limit": {"50"}}
	for {
		var page v2.PoolListResponse
		if err := request(ctx, l.api+"/v2/pools?"+query.Encode(), nil, &page); err != nil {
			return nil, err
		}
		if page.Data.Items == nil || unsafeSource(page.Quality, page.Watermark) {
			return nil, errData
		}
		for _, p := range page.Data.Items {
			token, pool := address(p.TokenAddress), address(p.PoolAddress)
			if p.ChainId != "125" || p.QuoteAssetDecimals != 6 || token == address(p.QuoteAssetAddress) ||
				token == "" || pool == "" || seen[token] || seen[pool] || token == pool {
				return nil, errData
			}
			seen[token], seen[pool] = true, true
			n.Read++
			if l.deny[token] {
				n.Denied++
				continue
			}
			result = append(result, listing{token: token, pool: pool})
		}
		if page.NextCursor == nil {
			break
		}
		cursor := *page.NextCursor
		if cursor == "" || len(cursor) > 2048 || cursors[cursor] || len(page.Data.Items) == 0 {
			return nil, errData
		}
		cursors[cursor] = true
		query.Set("cursor", cursor)
	}
	return result, nil
}

func (l *link) names(ctx context.Context, tokens []string) (map[string]metadata.PublicMetadata, error) {
	var names map[string]metadata.PublicMetadata
	if err := request(ctx, l.metadata+"/metadata/batch?addresses="+url.QueryEscape(strings.Join(tokens, ",")), nil, &names); err != nil {
		return nil, err
	}
	if names == nil {
		return nil, errData
	}
	for token, m := range names {
		if address(m.TokenAddress) != token || token == "" {
			return nil, errData
		}
	}
	return names, nil
}

// Read the entire HTTP snapshot before writing, including any continuation pages.
func (l *link) snapshot(ctx context.Context, n *counts) ([]quote, error) {
	listings, err := l.listings(ctx, n)
	if err != nil {
		return nil, err
	}
	if n.Read >= 100 {
		extra, err := l.overflow(ctx, listings, n)
		if err != nil {
			return nil, err
		}
		listings = append(listings, extra...)
	}
	// Metadata may lead the pool list. Count each extra token once, even
	// across batches, without treating an unsolicited pair as a listing.
	accounted := make(map[string]bool, len(listings))
	for _, item := range listings {
		accounted[item.token] = true
	}
	var rows []quote
	seen := map[string]bool{}
	for group := range slices.Chunk(listings, 25) {
		var tokens, pools []string
		for _, item := range group {
			if seen[item.pool] {
				return nil, errData
			}
			seen[item.pool] = true
			if item.meta == nil {
				tokens = append(tokens, item.token)
			}
			pools = append(pools, item.pool)
		}
		var names map[string]metadata.PublicMetadata
		var nameErr error
		var stats v2.StatsBatchResponse
		var tasks sync.WaitGroup
		if len(tokens) > 0 {
			tasks.Go(func() { names, nameErr = l.names(ctx, tokens) })
		}
		err = request(ctx, l.api+"/v2/pools/stats:batch", &v2.StatsBatchRequest{PoolAddresses: pools}, &stats)
		tasks.Wait()
		if err != nil {
			return nil, err
		}
		if nameErr != nil {
			return nil, nameErr
		}
		if stats.Data.Items == nil || unsafeSource(stats.Quality, stats.Watermark) {
			return nil, errData
		}
		for token, m := range names {
			if !accounted[token] && !l.deny[token] && m.PoolAddress != nil {
				n.Missing++
				accounted[token] = true
			}
		}
		byPool := map[string]v2.PoolStats{}
		for _, s := range stats.Data.Items {
			pool := address(s.PoolAddress)
			if !slices.Contains(pools, pool) || byPool[pool].PoolAddress != "" {
				return nil, errData
			}
			byPool[pool] = s
		}
		for _, item := range group {
			m := names[item.token]
			if item.meta != nil {
				m = *item.meta
			}
			if m.PoolAddress != nil && address(*m.PoolAddress) != item.pool {
				return nil, errData
			}
			s := byPool[item.pool]
			if s.SpotPriceWad.Value == nil || s.TotalSupplyValuationUsdlRaw == nil || s.Volume24hRaw == "" || s.SupplyValuationQuality == "unavailable" {
				n.Missing++
				continue
			}
			q := quote{
				Hash:   item.token[2:],
				Price:  scale(string(*s.SpotPriceWad.Value), 18),
				Cap:    scale(string(*s.TotalSupplyValuationUsdlRaw), 6),
				Volume: scale(string(s.Volume24hRaw), 6),
				Name:   field(m.Name), Symbol: field(m.Symbol),
			}
			if unsafeSource("", &s.Watermark) || q.Price == "" || *s.SpotPriceWad.Value == "0" ||
				q.Cap == "" || *s.TotalSupplyValuationUsdlRaw == "0" || q.Volume == "" {
				n.Invalid++
				continue
			}
			q.source = reading{pool: item.pool, wad: string(*s.SpotPriceWad.Value)}
			pos := s.SourceUpperPosition
			if pos.ChainId != "125" || !q.source.setPosition(pos) {
				n.Invalid++
				continue
			}
			q.Icon = picture(m.Images.Logo)
			rows = append(rows, q)
		}
	}
	return rows, nil
}

// The published "new" snapshot currently stops at 100. On saturation, ask
// public metadata which remaining explorer contracts have a canonical pool.
// A bare token_address in that response is just an echo, never membership.
func (l *link) overflow(ctx context.Context, listed []listing, n *counts) ([]listing, error) {
	known := map[string]bool{}
	for _, p := range listed {
		known[p.token] = true
	}
	var extra []listing
	after := ""
	for {
		page, err := l.addresses(ctx, after)
		if err != nil {
			return nil, err
		}
		var tokens []string
		for _, hash := range page {
			token := address("0x" + hash)
			if token != "" && !known[token] && !l.deny[token] {
				tokens = append(tokens, token)
			}
		}
		if len(tokens) > 0 {
			names, err := l.names(ctx, tokens)
			if err != nil {
				return nil, err
			}
			for _, token := range tokens {
				if p := names[token].PoolAddress; p != nil {
					pool := address(*p)
					if pool == "" || pool == token {
						return nil, errData
					}
					m := names[token]
					extra = append(extra, listing{token: token, pool: pool, meta: &m})
					n.Read++
				}
			}
		}
		if len(page) < 100 {
			return extra, nil
		}
		after = page[len(page)-1]
	}
}

func (r *reading) setPosition(p v2.ChainPosition) bool {
	for i, value := range []v2.UInt256{p.Height, p.TransactionIndex, p.LogIndex} {
		v, err := strconv.ParseUint(string(value), 10, 64)
		if err != nil {
			return false
		}
		r.position[i] = v
	}
	return true
}

func picture(raw *string) string {
	if raw == nil || len(*raw) > 512 || strings.ContainsAny(*raw, "?#") {
		return ""
	}
	u, err := url.Parse(*raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return ""
	}
	icon := u.String()
	if len(icon) > 512 {
		return ""
	}
	return icon
}

func field(s *string) string {
	if s == nil || strings.ContainsRune(*s, 0) {
		return ""
	}
	return strings.TrimSpace(*s)
}

var integer = regexp.MustCompile("^(0|[1-9][0-9]{0,77})$")

// Move the decimal point as text. No binary float conversion on either side.
func scale(raw string, places int) string {
	if !integer.MatchString(raw) {
		return ""
	}
	if len(raw) <= places {
		raw = strings.Repeat("0", places+1-len(raw)) + raw
	}
	i := len(raw) - places
	return raw[:i] + "." + raw[i:]
}
