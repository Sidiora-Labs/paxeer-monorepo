package rest

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/chain/profile"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
)

var errPoolStateUnavailable = errors.New("pool state projection unavailable")

type feePending struct{ ready <-chan struct{} }

func (*feePending) Error() string { return "fee attestation pending" }
func (*feePending) Unwrap() error { return errPoolStateUnavailable }

type poolDocument struct {
	Pool  map[string]any
	Token map[string]any
}

func chainPosition(p accounting.SourcePosition) map[string]any {
	return map[string]any{literalChainId: "125", "height": p.Height, "transactionIndex": p.TransactionIndex, "logIndex": p.LogIndex, "transactionHash": p.TransactionHash, "blockHash": p.BlockHash}
}

func tokenDocument(row store.PoolRegistryRow) map[string]any {
	token := map[string]any{literalAddress: row.Token, "name": "", "symbol": "", literalDecimals: nil, "decimalsQuality": literalUnavailable, "totalSupplyRaw": nil, "supplyQuality": literalUnavailable, "sourcePosition": nil, "metadataRevision": "0", "logoAssetId": nil}
	if m := row.Metadata; m != nil {
		token["name"], token["symbol"] = coinText(m.Name, m.Symbol)
		token[literalDecimals] = int(m.Decimals)
		token["decimalsQuality"] = literalVerified
		token["totalSupplyRaw"] = m.TotalSupply
		token["supplyQuality"] = literalVerified
		token["sourcePosition"] = chainPosition(m.Position)
	}
	return token
}

func resolvePools(ctx context.Context, o ProductionReadOptions, pools []string) (map[string]poolDocument, error) {
	return resolveWithProjection(ctx, o, pools, nil)
}

func resolveWithProjection(ctx context.Context, o ProductionReadOptions, pools []string, projection *store.PublicProjection) (map[string]poolDocument, error) {
	registry, err := o.Store.PoolRegistry(ctx, pools)
	if err != nil {
		return nil, err
	}
	out := map[string]poolDocument{}
	if len(registry) == 0 {
		return out, nil
	}
	known := make([]string, 0, len(registry))
	for pool := range registry {
		known = append(known, pool)
	}
	sort.Strings(known)
	reserves, err := o.Store.PoolReserves(ctx, known)
	if err != nil {
		return nil, err
	}
	fees, err := o.Model.ObservedFeeBps(ctx, known)
	if err != nil {
		return nil, err
	}
	var feePolicy store.PoolFeePolicy
	if o.PoolFeePolicy != nil {
		feePolicy = o.PoolFeePolicy()
	}
	for _, pool := range known {
		if _, ok := fees[pool]; !ok && o.RequestFee != nil && len(pools) == 1 {
			created := registry[pool].BlockTimestamp
			if _, ok := feePolicy.FeeBps(created); !ok {
				if ready := o.RequestFee(created); ready != nil {
					return nil, &feePending{ready}
				}
				// A concurrent refresh may have won the race with registration.
				if o.PoolFeePolicy != nil {
					feePolicy = o.PoolFeePolicy()
				}
			}
		}
		if _, hasState := reserves[pool]; !hasState {
			state, ok := projectedReserves(registry[pool], projection)
			if !ok {
				return nil, errPoolStateUnavailable
			}
			reserves[pool] = state
		}
		if _, hasFee := fees[pool]; !hasFee {
			fee, available := feePolicy.FeeBps(reserves[pool].CreatedAt)
			if !available {
				return nil, errPoolStateUnavailable
			}
			fees[pool] = fee
		}
	}
	homeChains, err := o.Store.PoolHomeChains(ctx, known)
	if err != nil {
		return nil, err
	}
	for _, pool := range known {
		row := registry[pool]
		state, hasState := reserves[pool]
		fee, hasFee := fees[pool]
		if !hasState || !hasFee {
			return nil, errPoolStateUnavailable
		}
		virtual, okVirtual := new(big.Int).SetString(string(state.VirtualUsdl), 10)
		real, okReal := new(big.Int).SetString(string(state.RealUsdl), 10)
		if !okVirtual || !okReal {
			return nil, store.ErrDataIntegrity
		}
		effective := new(big.Int).Add(virtual, real)
		if effective.BitLen() > 256 {
			return nil, store.ErrDataIntegrity
		}
		out[pool] = poolDocument{Pool: map[string]any{
			literalChainId:                   "125",
			"homeChain":                      homeChains[pool],
			literalPoolAddress:               row.Pool,
			literalTokenAddress:              row.Token,
			literalCreator:                   row.Creator,
			"createdPosition":                chainPosition(row.Position),
			literalCreatedAt:                 time.Unix(row.BlockTimestamp, 0).UTC().Format("2006-01-02T15:04:05.000Z"),
			"virtualUsdlReserveRaw":          string(state.VirtualUsdl),
			literalRealUsdlBalanceRaw:        string(state.RealUsdl),
			"effectivePricingUsdlReserveRaw": effective.String(),
			"tokenReserveRaw":                string(state.Token),
			"quoteAssetAddress":              strings.ToLower(profile.USDLAddress),
			"quoteAssetDecimals":             6,
			"feeBps":                         fee,
		}, Token: tokenDocument(row)}
	}
	return out, nil
}

func writePoolReadError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, errPoolStateUnavailable), errors.Is(err, store.ErrAccountingNotReady):
		WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
	default:
		WriteReadError(w, r, err)
	}
}

func preferPoolWait(r *http.Request, o ProductionReadOptions) bool {
	return o.WatchPool != nil && r.Header.Get("Prefer") == "wait=1"
}

func poolDetail(o ProductionReadOptions) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		pool, ok := poolParameter(w, r)
		if !ok {
			return
		}
		if len(r.URL.Query()) != 0 {
			WriteV2APIError(w, r, 400, literalQUERYINVALID)
			return
		}
		if o.Store == nil {
			WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			return
		}
		// Register before reading to cover a projection committed during the read.
		// Only the coin page opts into the bounded wait on an initial miss.
		var ready <-chan struct{}
		var deadline time.Time
		if preferPoolWait(r, o) {
			deadline = time.Now().Add(time.Second)
			var release func()
			ready, release = o.WatchPool(pool)
			defer release()
		}
		for {
			values, err := o.Model.PublicProjections(r.Context(), []string{"market.stats." + pool})
			if err != nil {
				WriteReadError(w, r, err)
				return
			}
			var projection *store.PublicProjection
			if len(values) == 1 {
				projection = &values[0]
			}
			docs, err := resolveWithProjection(r.Context(), o, []string{pool}, projection)
			doc, found := docs[pool]
			if err != nil && !errors.Is(err, errPoolStateUnavailable) {
				writePoolReadError(w, r, err)
				return
			}
			if err == nil && found && len(values) == 1 {
				writeProjectionEnvelope(w, r, "PoolDetailResponse", map[string]any{literalPool: doc.Pool, literalToken: doc.Token, literalStats: values[0].Payload}, &values[0])
				return
			}
			// A known creation can await a later authority flight. Unknown
			// addresses retain the original one-second limit.
			var pending *feePending
			var refreshed <-chan struct{}
			if !deadline.IsZero() && errors.As(err, &pending) {
				refreshed = pending.ready
			}
			if ready != nil || refreshed != nil {
				end := deadline
				if refreshed != nil || found {
					end = end.Add(time.Second)
				}
				select {
				case <-refreshed:
				case <-ready:
					ready = nil
				case <-time.After(time.Until(end)):
					ready = nil
					deadline = time.Time{}
				case <-r.Context().Done():
					writePoolReadError(w, r, r.Context().Err())
					return
				}
				continue
			}
			if err != nil {
				writePoolReadError(w, r, err)
			} else if !found {
				WriteV2APIError(w, r, 404, literalNOTFOUND)
			} else {
				WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			}
			return
		}
	}
}

type poolListCursor struct {
	SnapshotID string `json:"snapshotId"`
	Offset     int    `json:"offset"`
}

func encodePoolListCursor(c poolListCursor) string {
	raw, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(raw)
}

func decodePoolListCursor(token string) (poolListCursor, error) {
	var c poolListCursor
	if token == "" || len(token) > 256 {
		return c, store.ErrCursorInvalid
	}
	raw, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil {
		return c, store.ErrCursorInvalid
	}
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&c) != nil || c.Offset < 0 || c.SnapshotID == "" {
		return c, store.ErrCursorInvalid
	}
	return c, nil
}

// poolListQuery is a validated GET /v2/pools request.
type poolListQuery struct {
	sort      string
	limit     int
	cursor    string
	hasCursor bool
}

// poolListRequest validates GET /v2/pools. On failure it has already written
// the v2 error.
func poolListRequest(w http.ResponseWriter, r *http.Request) (poolListQuery, bool) {
	q := r.URL.Query()
	for key, values := range q {
		if (key != literalSort && key != literalCursor && key != literalLimit) || len(values) != 1 {
			WriteV2APIError(w, r, 422, "FIELD_UNKNOWN")
			return poolListQuery{}, false
		}
	}
	limit, err := boundedInteger(q.Get(literalLimit), 50, 1, 100)
	if err != nil {
		WriteV2APIError(w, r, 422, literalFIELDINVALID)
		return poolListQuery{}, false
	}
	out := poolListQuery{sort: q.Get(literalSort), limit: limit}
	shape := map[string]any{literalSort: out.sort, literalLimit: limit}
	if token, present := q[literalCursor]; present {
		if token[0] == "" {
			WriteV2APIError(w, r, 400, literalCURSORINVALID)
			return poolListQuery{}, false
		}
		shape[literalCursor] = token[0]
		out.cursor, out.hasCursor = token[0], true
	}
	raw, _ := json.Marshal(shape)
	if interfaces.ValidateJSON("PoolListRequest", raw) != nil {
		WriteV2APIError(w, r, 422, literalFIELDINVALID)
		return poolListQuery{}, false
	}
	return out, true
}

func poolList(o ProductionReadOptions) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		request, ok := poolListRequest(w, r)
		if !ok {
			return
		}
		if o.Store == nil {
			WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			return
		}
		values, err := o.Model.PublicProjections(r.Context(), []string{"market.rankings." + request.sort})
		if err != nil {
			WriteReadError(w, r, err)
			return
		}
		if len(values) != 1 {
			WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			return
		}
		var snapshot struct {
			SnapshotID string `json:"snapshotId"`
			Items      []struct {
				Pool string `json:"poolAddress"`
				Rank int64  `json:"rank"`
			} `json:"items"`
		}
		if json.Unmarshal(values[0].Payload, &snapshot) != nil || snapshot.SnapshotID == "" {
			WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
			return
		}
		ranked := make([]string, 0, len(snapshot.Items))
		sort.SliceStable(snapshot.Items, func(i, j int) bool {
			if snapshot.Items[i].Rank != snapshot.Items[j].Rank {
				return snapshot.Items[i].Rank < snapshot.Items[j].Rank
			}
			return strings.ToLower(snapshot.Items[i].Pool) < strings.ToLower(snapshot.Items[j].Pool)
		})
		for _, item := range snapshot.Items {
			pool, addressErr := store.Address(item.Pool)
			if addressErr != nil {
				WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
				return
			}
			ranked = append(ranked, pool)
		}
		offset := 0
		if request.hasCursor {
			cursor, cursorErr := decodePoolListCursor(request.cursor)
			if cursorErr != nil {
				WriteV2APIError(w, r, 400, literalCURSORINVALID)
				return
			}
			if cursor.SnapshotID != snapshot.SnapshotID {
				WriteV2APIError(w, r, 409, "RESNAPSHOT_REQUIRED")
				return
			}
			if cursor.Offset > len(ranked) {
				WriteV2APIError(w, r, 400, literalCURSORINVALID)
				return
			}
			offset = cursor.Offset
		}
		end := offset + request.limit
		if end > len(ranked) {
			end = len(ranked)
		}
		page := ranked[offset:end]
		items := []map[string]any{}
		if len(page) > 0 {
			docs, resolveErr := resolvePools(r.Context(), o, page)
			if resolveErr != nil {
				writePoolReadError(w, r, resolveErr)
				return
			}
			for _, pool := range page {
				doc, found := docs[pool]
				if !found {
					WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
					return
				}
				items = append(items, doc.Pool)
			}
		}
		var next any
		if end < len(ranked) {
			next = encodePoolListCursor(poolListCursor{SnapshotID: snapshot.SnapshotID, Offset: end})
		}
		writePagedProjectionEnvelope(w, r, "PoolListResponse", map[string]any{literalItems: items}, &values[0], next)
	}
}

type holdersUpstream struct {
	target *url.URL
	client *http.Client
}

func newHoldersUpstream(origin string) (*holdersUpstream, error) {
	if origin == "" {
		return &holdersUpstream{}, nil
	}
	target, err := url.Parse(origin)
	if err != nil || target.Host == "" || target.User != nil || target.RawQuery != "" || target.Fragment != "" || target.Path != "" && target.Path != "/" || (target.Scheme != literalHttps && target.Scheme != literalHttp) {
		return nil, errors.New("stats_service_origin_invalid")
	}
	return &holdersUpstream{target: target, client: &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{ResponseHeaderTimeout: 2 * time.Second, MaxIdleConnsPerHost: 8}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}, nil
}

var holdersUpstreamCodes = map[string]int{literalCURSORINVALID: 400, literalNOTFOUND: 404, "RESNAPSHOT_REQUIRED": 409, literalFIELDINVALID: 422, "FIELD_UNKNOWN": 422, literalDEPENDENCYUNAVAILABLE: 503, literalINTEGRITYQUARANTINED: 503}

// holdersQuery is a validated GET /v2/pools/{poolAddress}/holders request.
type holdersQuery struct {
	pool      string
	limit     int
	cursor    string
	hasCursor bool
}

// holdersRequest validates GET /v2/pools/{poolAddress}/holders. On failure it
// has already written the v2 error.
func holdersRequest(w http.ResponseWriter, r *http.Request) (holdersQuery, bool) {
	pool, ok := poolParameter(w, r)
	if !ok {
		return holdersQuery{}, false
	}
	q := r.URL.Query()
	for key, values := range q {
		if (key != literalCursor && key != literalLimit) || len(values) != 1 {
			WriteV2APIError(w, r, 422, "FIELD_UNKNOWN")
			return holdersQuery{}, false
		}
	}
	limit, err := boundedInteger(q.Get(literalLimit), 50, 1, 100)
	if err != nil {
		WriteV2APIError(w, r, 422, literalFIELDINVALID)
		return holdersQuery{}, false
	}
	out := holdersQuery{pool: pool, limit: limit}
	shape := map[string]any{literalPoolAddress: pool, literalLimit: limit}
	if token, present := q[literalCursor]; present {
		if token[0] == "" {
			WriteV2APIError(w, r, 400, literalCURSORINVALID)
			return holdersQuery{}, false
		}
		shape[literalCursor] = token[0]
		out.cursor, out.hasCursor = token[0], true
	}
	raw, _ := json.Marshal(shape)
	if interfaces.ValidateJSON("HoldersRequest", raw) != nil {
		WriteV2APIError(w, r, 422, literalFIELDINVALID)
		return holdersQuery{}, false
	}
	return out, true
}

func holdersProxy(u *holdersUpstream) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		query, ok := holdersRequest(w, r)
		if !ok {
			return
		}
		pool := query.pool
		upstreamQuery := url.Values{literalLimit: {strconv.Itoa(query.limit)}}
		if query.hasCursor {
			upstreamQuery.Set(literalCursor, query.cursor)
		}
		if u == nil || u.target == nil || u.client == nil {
			WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			return
		}
		endpoint := u.target.JoinPath("v1", "pools", pool, "holders")
		endpoint.RawQuery = upstreamQuery.Encode()
		request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, endpoint.String(), nil)
		if err != nil {
			WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			return
		}
		request.Header.Set("Accept", "application/json")
		request.Header.Set("X-Request-ID", responseRequestID(w))
		response, err := u.client.Do(request)
		if err != nil {
			WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			return
		}
		defer func() {
			if err := response.Body.Close(); err != nil {
				slog.Warn("close upstream response", "error", err)
			}
		}()
		body, err := io.ReadAll(io.LimitReader(response.Body, int64(store.PublicJSONMaxBytes)+1))
		if err != nil || len(body) > store.PublicJSONMaxBytes {
			WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
			return
		}
		if response.StatusCode != http.StatusOK {
			var failure struct {
				Code string `json:"code"`
			}
			if json.Unmarshal(body, &failure) != nil {
				WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
				return
			}
			status, known := holdersUpstreamCodes[failure.Code]
			if !known || status != response.StatusCode {
				WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
				return
			}
			WriteV2APIError(w, r, status, failure.Code)
			return
		}
		var envelope map[string]json.RawMessage
		if json.Unmarshal(body, &envelope) != nil {
			WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
			return
		}
		id, _ := json.Marshal(responseRequestID(w))
		envelope[literalRequestId] = id
		out, err := json.Marshal(envelope)
		if err != nil || len(out) > store.PublicJSONMaxBytes || interfaces.ValidateJSON("HoldersResponse", out) != nil {
			WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(response.Header.Get("Cache-Control"), "private") {
			w.Header().Set("Cache-Control", "private, no-store")
		} else {
			w.Header().Set("Cache-Control", "no-store")
		}
		_, _ = w.Write(out)
	}
}

func platformMetricsV2(st *store.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		for key, values := range q {
			if key != literalWindow || len(values) != 1 {
				WriteV2APIError(w, r, 422, "FIELD_UNKNOWN")
				return
			}
		}
		raw, _ := json.Marshal(map[string]any{literalWindow: q.Get(literalWindow)})
		if interfaces.ValidateJSON("PlatformRequest", raw) != nil {
			WriteV2APIError(w, r, 422, literalFIELDINVALID)
			return
		}
		if q.Get(literalWindow) != "24h" {
			WriteV2APIError(w, r, 501, "FEATURE_UNAVAILABLE")
			return
		}
		if st == nil {
			WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			return
		}
		cached, found, err := st.CachedJSON(r.Context(), "platform:metrics")
		if err != nil {
			WriteReadError(w, r, err)
			return
		}
		if !found {
			WriteV2APIError(w, r, 503, literalDEPENDENCYUNAVAILABLE)
			return
		}
		var metrics struct {
			TotalVolume24h      string `json:"totalVolume24h"`
			UniqueTraders24h    int64  `json:"uniqueTraders24h"`
			TotalTokensLaunched int64  `json:"totalTokensLaunched"`
			UpdatedAt           int64  `json:"updatedAt"`
			// Interface 2.2.0 window totals of the same stats-workers aggregate;
			// absent from an aggregate written before they existed.
			TotalMarketCap       *string `json:"totalMarketCap"`
			TotalTransactions24h *int64  `json:"totalTransactions24h"`
			NewTokens24h         *int64  `json:"newTokens24h"`
			// The source block the figures stand at, the end of their
			// windows (that block's time) and whether this is the last good
			// document served while the source is not current; absent from
			// an aggregate written before the stats workers carried them.
			WindowEnd int64              `json:"windowEnd"`
			Watermark *platformWatermark `json:"watermark"`
			Stale     bool               `json:"stale"`
		}
		if json.Unmarshal(cached, &metrics) != nil || metrics.UpdatedAt <= 0 || metrics.UniqueTraders24h < 0 || metrics.TotalTokensLaunched < 0 || metrics.WindowEnd < 0 {
			WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
			return
		}
		// generatedAt is the time the figures refer to: the end of their
		// windows, which is the source block's time when a watermark is set.
		generatedAt := metrics.UpdatedAt
		if metrics.WindowEnd > 0 {
			generatedAt = metrics.WindowEnd
		}
		var watermark any
		if metrics.Watermark != nil {
			carried, err := metrics.Watermark.envelope()
			if err != nil {
				WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
				return
			}
			watermark = carried
		}
		quality := envelopeQuality(r)
		if metrics.Stale {
			quality = qualityStale
		}
		data := map[string]any{"volumeUsdlRaw": metrics.TotalVolume24h, "pools": strconv.FormatInt(metrics.TotalTokensLaunched, 10), "activeWallets": strconv.FormatInt(metrics.UniqueTraders24h, 10)}
		if metrics.TotalMarketCap != nil {
			if _, err := store.ParseUInt256(*metrics.TotalMarketCap); err != nil {
				WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
				return
			}
			data["totalMarketCapUsdlRaw"] = *metrics.TotalMarketCap
		}
		for name, count := range map[string]*int64{"trades": metrics.TotalTransactions24h, "newPools": metrics.NewTokens24h} {
			if count == nil {
				continue
			}
			if *count < 0 {
				WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
				return
			}
			data[name] = strconv.FormatInt(*count, 10)
		}
		body, err := json.Marshal(map[string]any{literalRequestId: responseRequestID(w), literalData: data, literalRevision: nil, literalWatermark: watermark, literalQuality: quality, literalNextCursor: nil, literalGeneratedAt: time.Unix(generatedAt, 0).UTC().Format("2006-01-02T15:04:05.000Z")})
		if err != nil || len(body) > store.PublicJSONMaxBytes || interfaces.ValidateJSON("PlatformResponse", body) != nil {
			WriteV2APIError(w, r, 503, literalINTEGRITYQUARANTINED)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(body)
	}
}

// platformWatermark is the canonical source block the stats workers' platform
// document stands at; BlockTime (unix seconds) is when the source recorded the
// block complete.
type platformWatermark struct {
	ChainID      string `json:"chainId"`
	SourceStream string `json:"sourceStream"`
	Height       string `json:"height"`
	BlockHash    string `json:"blockHash"`
	BlockTime    int64  `json:"blockTime"`
}

// envelope is the carried source block as the public Watermark. The document
// is a projection at that height, so the height is its projection revision.
func (p platformWatermark) envelope() (map[string]any, error) {
	height, err := strconv.ParseUint(p.Height, 10, 63)
	if err != nil || height == 0 || strconv.FormatUint(height, 10) != p.Height || p.ChainID != "125" || p.SourceStream == "" || p.BlockTime <= 0 || p.BlockTime > 253402300799 {
		return nil, store.ErrDataIntegrity
	}
	watermark := map[string]any{literalChainId: "125", "height": p.Height, "blockHash": p.BlockHash, "projectionRevision": p.Height, "observedAt": time.Unix(p.BlockTime, 0).UTC().Format("2006-01-02T15:04:05.000Z"), "integrity": "healthy"}
	raw, err := json.Marshal(watermark)
	if err != nil || interfaces.ValidateJSON("Watermark", raw) != nil {
		return nil, store.ErrDataIntegrity
	}
	return watermark, nil
}

// projectedReserves is only used when the legacy snapshot is missing. The
// worker books swaps and syncs against the TokenDeployed supply. Use that
// creation amount and the net circulation at the emitted spot, bound to
// one watermark. Invert ReserveLib.getPrice only for a unique integer solution.
func projectedReserves(row store.PoolRegistryRow, p *store.PublicProjection) (store.PoolReserves, bool) {
	var zero store.PoolReserves
	if p == nil || row.Metadata == nil {
		return zero, false
	}
	var v struct {
		PoolAddress, TotalSupplyRaw, CirculatingSupplyRaw, SpotPriceWad, RealUsdlBalanceRaw, CirculationModel, SupplyValuationQuality string
		Watermark                                                                                                                     struct{ Height, Integrity string }
	}
	if json.Unmarshal(p.Payload, &v) != nil || v.PoolAddress != row.Pool || v.TotalSupplyRaw != row.Metadata.TotalSupply || v.SupplyValuationQuality != "verified" || v.CirculationModel != "supply_minus_pool_reserve_v1" || v.Watermark.Integrity != "healthy" {
		return zero, false
	}
	height, err := strconv.ParseInt(v.Watermark.Height, 10, 64)
	created, e := strconv.ParseInt(row.Position.Height, 10, 64)
	if err != nil || e != nil || height < created {
		return zero, false
	}
	var amounts [4]*big.Int
	for i, s := range []string{row.Metadata.TotalSupply, v.CirculatingSupplyRaw, v.SpotPriceWad, v.RealUsdlBalanceRaw} {
		if _, err := store.ParseUInt256(s); err != nil {
			return zero, false
		}
		amounts[i], _ = new(big.Int).SetString(s, 10)
	}
	token := new(big.Int).Sub(amounts[0], amounts[1])
	price, real := amounts[2], amounts[3]
	if token.Sign() <= 0 || price.Sign() <= 0 {
		return zero, false
	}
	// price*T <= effective*WAD < (price+1)*T.
	wad := big.NewInt(1e18)
	lo := new(big.Int).Mul(price, token)
	hi := new(big.Int).Add(lo, token)
	effective := new(big.Int).Add(lo, new(big.Int).Sub(wad, big.NewInt(1)))
	effective.Quo(effective, wad)
	scaled := new(big.Int).Mul(effective, wad)
	if scaled.Cmp(hi) >= 0 || new(big.Int).Add(scaled, wad).Cmp(hi) < 0 || effective.BitLen() > 256 || effective.Cmp(real) <= 0 {
		return zero, false
	}
	return store.PoolReserves{VirtualUsdl: store.UInt256(new(big.Int).Sub(effective, real).String()), RealUsdl: store.UInt256(v.RealUsdlBalanceRaw), Token: store.UInt256(token.String()), CreatedAt: row.BlockTimestamp, Height: height}, true
}
