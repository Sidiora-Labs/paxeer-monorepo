package rest

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

type AccountingV2Handler struct {
	Store               *store.AccountingReadModel
	SigningKey          []byte
	PreviousSigningKeys [][]byte
}

func RegisterAccountingV2(r chi.Router, st *store.AccountingReadModel, key []byte) {
	h := AccountingV2Handler{Store: st, SigningKey: append([]byte(nil), key...)}
	r.Method("GET", "/v2/pools/{poolAddress}/trades", ResponseMetadata(http.HandlerFunc(h.Trades)))
	r.Method("GET", "/v2/pools/{poolAddress}/candles", ResponseMetadata(http.HandlerFunc(h.Candles)))
}
func RegisterAccountingV2WithAdmission(r chi.Router, st *store.AccountingReadModel, key []byte, previous [][]byte, admission *Admission) error {
	if r == nil || st == nil || len(key) != 32 || len(previous) > 4 || admission == nil {
		return store.ErrAccountingNotReady
	}
	h := AccountingV2Handler{Store: st, SigningKey: append([]byte(nil), key...)}
	for _, old := range previous {
		if len(old) != 32 {
			return store.ErrAccountingNotReady
		}
		h.PreviousSigningKeys = append(h.PreviousSigningKeys, append([]byte(nil), old...))
	}
	r.Method("GET", "/v2/pools/{poolAddress}/trades", ResponseMetadata(admission.Middleware(AdmissionHistory)(http.HandlerFunc(h.Trades))))
	r.Method("GET", "/v2/pools/{poolAddress}/candles", ResponseMetadata(admission.Middleware(AdmissionHistory)(http.HandlerFunc(h.Candles))))
	return nil
}

func accountingFilter(r store.AccountingPageRequest, candles bool) []byte {
	raw, _ := json.Marshal([]any{"public-accounting-cursor-v2", "125", candles, r.Pool, r.Interval, r.Side, r.From, r.To, r.Limit})
	digest := sha256.Sum256(raw)
	return digest[:16]
}
func (h AccountingV2Handler) sign(r store.AccountingPageRequest, candles bool, snapshot string, boundary, upper int64) (string, error) {
	if len(h.SigningKey) < 32 || boundary < 0 || upper < 1 {
		return "", store.ErrAccountingNotReady
	}
	id, err := uuid.Parse(snapshot)
	if err != nil {
		return "", fmt.Errorf("%w check=cursor_snapshot", store.ErrDataIntegrity)
	}
	observed, err := time.Parse("2006-01-02T15:04:05.000Z", r.SnapshotObservedAt)
	if err != nil || observed.UnixMilli() < 0 {
		return "", fmt.Errorf("%w check=cursor_observed_at", store.ErrDataIntegrity)
	}
	expiry := r.CursorExpires
	if expiry == 0 {
		expiry = time.Now().Add(15 * time.Minute).Unix()
	}
	if expiry < 0 {
		return "", fmt.Errorf("%w check=cursor_expiry", store.ErrDataIntegrity)
	}
	raw := make([]byte, 115, store.SignedCursorBytes)
	raw[0] = 1
	binary.BigEndian.PutUint16(raw[1:3], 125)
	copy(raw[3:19], accountingFilter(r, candles))
	copy(raw[19:35], id[:])
	binary.BigEndian.PutUint64(raw[35:43], uint64(boundary))
	binary.BigEndian.PutUint64(raw[43:51], uint64(expiry))
	binary.BigEndian.PutUint64(raw[51:59], uint64(upper))
	binary.BigEndian.PutUint64(raw[59:67], uint64(observed.UnixMilli()))
	if !candles {
		if r.AfterOrder == nil {
			return "", fmt.Errorf("%w check=cursor_order", store.ErrDataIntegrity)
		}
		height, e1 := strconv.ParseUint(r.AfterOrder.Height, 10, 63)
		txIndex, e2 := strconv.ParseUint(r.AfterOrder.TransactionIndex, 10, 32)
		logIndex, e3 := strconv.ParseUint(r.AfterOrder.LogIndex, 10, 32)
		eventID, e4 := hex.DecodeString(r.AfterEventID)
		if e1 != nil || e2 != nil || e3 != nil || e4 != nil || len(eventID) != 32 {
			return "", fmt.Errorf("%w check=cursor_claims", store.ErrDataIntegrity)
		}
		binary.BigEndian.PutUint64(raw[67:75], height)
		binary.BigEndian.PutUint32(raw[75:79], uint32(txIndex))
		binary.BigEndian.PutUint32(raw[79:83], uint32(logIndex))
		copy(raw[83:115], eventID)
	}
	mac := hmac.New(sha256.New, h.SigningKey)
	mac.Write(raw)
	return base64.RawURLEncoding.EncodeToString(append(raw, mac.Sum(nil)...)), nil
}
func (h AccountingV2Handler) cursor(r store.AccountingPageRequest, candles bool, token string) (store.AccountingPageRequest, error) {
	invalid := func() (store.AccountingPageRequest, error) { return r, store.ErrCursorInvalid }
	if len(h.SigningKey) < 32 || len(token) > 256 || len(h.PreviousSigningKeys) > 4 {
		return invalid()
	}
	wire, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil || len(wire) != store.SignedCursorBytes {
		return invalid()
	}
	raw := wire[:115]
	signature := wire[115:]
	valid := false
	keys := append([][]byte{h.SigningKey}, h.PreviousSigningKeys...)
	for _, key := range keys {
		if len(key) < 32 {
			return invalid()
		}
		mac := hmac.New(sha256.New, key)
		mac.Write(raw)
		if hmac.Equal(signature, mac.Sum(nil)) {
			valid = true
		}
	}
	if !valid || raw[0] != 1 || binary.BigEndian.Uint16(raw[1:3]) != 125 || !hmac.Equal(raw[3:19], accountingFilter(r, candles)) {
		return invalid()
	}
	id, err := uuid.FromBytes(raw[19:35])
	if err != nil {
		return invalid()
	}
	boundary := binary.BigEndian.Uint64(raw[35:43])
	expiry := binary.BigEndian.Uint64(raw[43:51])
	upper := binary.BigEndian.Uint64(raw[51:59])
	observed := binary.BigEndian.Uint64(raw[59:67])
	now := time.Now()
	if boundary > math.MaxInt64 || upper < 1 || upper > math.MaxInt64 || expiry > math.MaxInt64 || observed > math.MaxInt64 || observed == 0 {
		return invalid()
	}
	if int64(expiry) <= now.Unix() || int64(expiry) > now.Add(15*time.Minute).Unix() || int64(observed) > now.UnixMilli() {
		return invalid()
	}
	r.ExpectedSnapshot = id.String()
	r.CursorExpires = int64(expiry)
	r.SnapshotObservedAt = time.UnixMilli(int64(observed)).UTC().Format("2006-01-02T15:04:05.000Z")
	value := int64(boundary)
	pinned := int64(upper)
	r.SnapshotSequence = &pinned
	if candles {
		if value > 253402300799 || value*1000 < r.From || value*1000 >= r.To {
			return invalid()
		}
		r.AfterStart = &value
	} else {
		if value < 1 || boundary > upper+1 {
			return invalid()
		}
		r.AfterSequence = &value
		height := binary.BigEndian.Uint64(raw[67:75])
		if height > 9223372036854775807 {
			return invalid()
		}
		r.AfterOrder = &accounting.SourcePosition{ChainID: "125", Height: strconv.FormatUint(height, 10), TransactionIndex: strconv.FormatUint(uint64(binary.BigEndian.Uint32(raw[75:79])), 10), LogIndex: strconv.FormatUint(uint64(binary.BigEndian.Uint32(raw[79:83])), 10)}
		r.AfterEventID = hex.EncodeToString(raw[83:115])
	}
	return r, nil
}
func accountingRequest(req *http.Request, candles bool) (store.AccountingPageRequest, string, error) {
	r := store.AccountingPageRequest{}
	if len(req.URL.RawQuery) > 4096 {
		return r, "", errors.New("query too large")
	}
	q, err := url.ParseQuery(req.URL.RawQuery)
	if err != nil {
		return r, "", err
	}
	allowed := map[string]bool{literalLimit: true, literalCursor: true}
	if candles {
		allowed["interval"] = true
		allowed["from"] = true
		allowed["to"] = true
	} else {
		allowed["side"] = true
	}
	for k, values := range q {
		if !allowed[k] || len(values) != 1 || values[0] == "" {
			return r, "", errors.New("unknown, duplicate or empty parameter")
		}
	}
	r.Pool, err = store.Address(chi.URLParam(req, literalPoolAddress))
	if err != nil {
		return r, "", err
	}
	r.Limit = 50
	max := store.MaxCanonicalTrades
	if candles {
		max = store.MaxCanonicalCandles
	}
	if value := q.Get(literalLimit); value != "" {
		n, err := strconv.Atoi(value)
		if err != nil || strconv.Itoa(n) != value || n < 1 || n > max {
			return r, "", errors.New("limit outside contract bound")
		}
		r.Limit = n
	}
	shape := map[string]any{literalPoolAddress: r.Pool, literalLimit: r.Limit}
	if token := q.Get(literalCursor); token != "" {
		shape[literalCursor] = token
	}
	name := "TradesRequest"
	if candles {
		name = "CandlesRequest"
		r.Interval = q.Get("interval")
		shape["interval"] = r.Interval
		parse := func(value string) (int64, error) {
			t, err := time.Parse("2006-01-02T15:04:05.000Z", value)
			if err != nil || t.UTC().Format("2006-01-02T15:04:05.000Z") != value || t.Unix() < 0 {
				return 0, errors.New("canonical bucket bounds require UTC millisecond formatting")
			}
			return t.UnixMilli(), nil
		}
		r.From, err = parse(q.Get("from"))
		if err != nil {
			return r, "", err
		}
		r.To, err = parse(q.Get("to"))
		if err != nil || r.To <= r.From {
			return r, "", errors.New("invalid half-open range")
		}
		shape["from"] = q.Get("from")
		shape["to"] = q.Get("to")
	} else {
		// Validate the effective page against the v2 contract. The original
		// limit remains bound to the signed cursor.
		shape[literalLimit] = min(r.Limit, store.MaxTradePageItems)
		r.Side = q.Get("side")
		if r.Side != "" {
			shape["side"] = r.Side
		}
	}
	raw, err := json.Marshal(shape)
	if err != nil {
		return r, "", err
	}
	if err = interfaces.ValidateJSON(name, raw); err != nil {
		return r, "", err
	}
	return r, q.Get(literalCursor), nil
}
func accountingError(w http.ResponseWriter, status int, code string, retry bool) {
	id := uuid.NewString()
	w.Header().Set("X-Request-ID", id)
	w.Header().Set("X-Schema-Version", "2")
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	var delay any
	if retry {
		delay = 1000
		w.Header().Set("Retry-After", "1")
	}
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"code": code, "message": code, literalRequestId: id, "retryable": retry, "retryAfterMs": delay, "fieldErrors": []any{}, "details": nil})
}
func (h AccountingV2Handler) Candles(w http.ResponseWriter, r *http.Request) { h.serve(w, r, true) }
func (h AccountingV2Handler) Trades(w http.ResponseWriter, r *http.Request)  { h.serve(w, r, false) }
func (h AccountingV2Handler) serve(w http.ResponseWriter, req *http.Request, candles bool) {
	r, token, err := accountingRequest(req, candles)
	if err != nil {
		WriteV2APIError(w, req, 422, literalFIELDINVALID)
		return
	}
	if token != "" {
		r, err = h.cursor(r, candles, token)
		if err != nil {
			WriteV2APIError(w, req, 400, literalCURSORINVALID)
			return
		}
	}
	if h.Store == nil {
		WriteV2NotConfiguredError(w, req)
		return
	}
	ctx, cancel := context.WithTimeout(req.Context(), 400*time.Millisecond)
	defer cancel()
	var page store.AccountingPage
	if candles {
		page, err = h.Store.Candles(ctx, r)
	} else {
		page, err = h.Store.Trades(ctx, r)
	}
	if err != nil && !errors.Is(err, store.ErrAccountingUntraded) {
		if errors.Is(err, store.ErrDataIntegrity) {
			LogAccountingUnavailable(w, req, err)
			WriteV2APIError(w, req, 503, literalINTEGRITYQUARANTINED)
		} else if token != "" && errors.Is(err, store.ErrAccountingNotReady) {
			WriteV2APIError(w, req, 400, literalCURSORINVALID)
		} else {
			LogAccountingUnavailable(w, req, err)
			WriteV2APIError(w, req, 503, literalDEPENDENCYUNAVAILABLE)
		}
		return
	}
	body, err := h.EncodeCachePage(r, candles, page, responseRequestID(w))
	if err != nil {
		LogAccountingUnavailable(w, req, err)
		WriteV2APIError(w, req, 503, literalINTEGRITYQUARANTINED)
		return
	}
	id := responseRequestID(w)
	w.Header().Set("X-Request-ID", id)
	w.Header().Set("X-Schema-Version", "2")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	//nolint:gosec // EncodeCachePage produces the declared JSON response bytes.
	_, _ = w.Write(body)
}

var ErrAccountingFields = errors.New("accounting request fields invalid")

func (h AccountingV2Handler) ParseCacheRequest(req *http.Request, candles bool) (store.AccountingPageRequest, error) {
	r, token, err := accountingRequest(req, candles)
	if err != nil {
		return r, ErrAccountingFields
	}
	if token != "" {
		return h.cursor(r, candles, token)
	}
	return r, nil
}
func (h AccountingV2Handler) EncodeCachePage(r store.AccountingPageRequest, candles bool, page store.AccountingPage, requestID string) ([]byte, error) {
	var next *string
	if page.NextStart != nil || page.NextSequence != nil {
		boundary := int64(0)
		if candles {
			boundary = *page.NextStart
		} else {
			boundary = *page.NextSequence
		}
		r.AfterOrder = page.NextOrder
		r.AfterEventID = page.NextEventID
		var snapshotWatermark struct {
			ObservedAt string `json:"observedAt"`
		}
		if json.Unmarshal(page.Watermark, &snapshotWatermark) != nil {
			return nil, fmt.Errorf("%w check=cursor_watermark", store.ErrDataIntegrity)
		}
		r.SnapshotObservedAt = snapshotWatermark.ObservedAt
		upper, parseErr := strconv.ParseInt(page.Revision, 10, 64)
		if parseErr != nil {
			return nil, fmt.Errorf("%w check=cursor_revision", store.ErrDataIntegrity)
		}
		value, err := h.sign(r, candles, page.SnapshotID, boundary, upper)
		if err != nil {
			return nil, err
		}
		next = &value
	}
	if candles {
		body, err := page.MarshalCandleResponse(requestID, next)
		if err != nil || len(body) > store.PublicJSONMaxBytes {
			return nil, &store.CandleIntegrityError{Check: "response_size"}
		}
		if interfaces.ValidateJSON("CandlesResponse", body) != nil {
			return nil, &store.CandleIntegrityError{Check: "response_schema"}
		}
		return body, nil
	}
	body, err := page.MarshalTradeResponse(requestID, next)
	if err != nil || len(body) > store.PublicJSONMaxBytes {
		return nil, fmt.Errorf("%w check=response_size", store.ErrDataIntegrity)
	}
	if interfaces.ValidateJSON("TradesResponse", body) != nil {
		return nil, fmt.Errorf("%w check=response_schema", store.ErrDataIntegrity)
	}
	return body, nil
}

func LogAccountingUnavailable(w http.ResponseWriter, r *http.Request, err error) {
	route := r.Pattern
	if ctx := chi.RouteContext(r.Context()); ctx != nil {
		if pattern := ctx.RoutePattern(); pattern != "" {
			route = pattern
		}
	}
	slog.ErrorContext(r.Context(), "accounting request unavailable", "route", route, "request_id", responseRequestID(w), "error", err)
}
