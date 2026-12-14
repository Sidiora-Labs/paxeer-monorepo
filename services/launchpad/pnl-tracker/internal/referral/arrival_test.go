package referral

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l18"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	"github.com/google/uuid"
)

func TestReferralArrival(t *testing.T) {
	s, _, alice, bob := productionReferralFixture(t)
	now := time.Now().UTC().Truncate(time.Second)
	s = splitService(t, s, "referral", func() time.Time { return now })
	cashback := splitService(t, s, "cashback", time.Now)
	var actor string
	h, err := NewHTTP([]*ProductionService{cashback, s}, func(*http.Request) (l18.Actor, error) { return l18.Actor{Wallet: actor}, nil })
	if err != nil {
		t.Fatal(err)
	}
	post := func(fn http.HandlerFunc, path, body, id string, status int, code string) []byte {
		t.Helper()
		req := httptest.NewRequest("POST", "/v2/me/referrals:"+path, strings.NewReader(body))
		req.Header.Set("Idempotency-Key", id)
		rec := httptest.NewRecorder()
		start := time.Now()
		fn(rec, req)
		var failure struct{ Code string }
		if rec.Code != 200 {
			_ = json.Unmarshal(rec.Body.Bytes(), &failure)
		}
		t.Logf("%s %d %s %.2f ms", path, rec.Code, failure.Code, float64(time.Since(start).Microseconds())/1000)
		if rec.Code != status || failure.Code != code || rec.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal(rec.Code, rec.Body.String())
		}
		return rec.Body.Bytes()
	}
	read := func(who string) l18.ReferralDashboard {
		t.Helper()
		actor = who
		rec := httptest.NewRecorder()
		h.Dashboard(rec, httptest.NewRequest("GET", "/v2/me/referrals", nil))
		var d l18.ReferralDashboard
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &d) != nil {
			t.Fatal(rec.Code, rec.Body.String())
		}
		t.Logf("dashboard clicks=%d bound=%d consent=%v binding=%v", d.Clicks, d.BoundAccounts, d.Consent.Consent, d.Binding != nil)
		return d
	}
	issue := func(who string) string {
		actor = who
		var c l18.ReferralCode
		if json.Unmarshal(post(h.IssueCode, "issue-code", "{}", uuid.NewString(), 200, ""), &c) != nil || c.Code == "" {
			t.Fatal("issue")
		}
		return fmt.Sprintf(`{"code":%q}`, c.Code)
	}
	link := issue(alice)
	const arrival = "click?arrival=true"
	actor = ""
	post(h.Click, "click", link, uuid.NewString(), 403, "FORBIDDEN")
	post(h.Click, arrival, `{"code":"abcdefghijkl"}`, uuid.NewString(), 404, "INVALID_ATTRIBUTION")
	post(h.Click, arrival, `{"code":"abcdefghijkl","consent":true}`, uuid.NewString(), 422, "INVALID_REQUEST")
	id := uuid.NewString()
	for i := 0; i < 2; i++ {
		var receipt struct {
			ArrivalID, Inviter string
			ExpiresAt          int64
		}
		raw := post(h.Click, arrival, link, id, 200, "")
		if json.Unmarshal(raw, &receipt) != nil || receipt.ArrivalID != id || receipt.Inviter != alice[:6]+"…"+alice[38:] || strings.Contains(string(raw), alice) || receipt.ExpiresAt != now.Add(l18.AttributionWindow).Unix() {
			t.Fatal(string(raw))
		}
	}
	if d := read(alice); d.Clicks != 1 || d.BoundAccounts != 0 || d.Consent.Consent {
		t.Fatal(d)
	}
	bind := func(id string) string { return fmt.Sprintf(`{"consent":true,"arrivalId":%q}`, id) }
	actor = ""
	post(h.Bind, "bind", bind(id), uuid.NewString(), 403, "FORBIDDEN")
	actor = alice
	post(h.Bind, "bind", bind(id), uuid.NewString(), 403, "SELF_INVITE")
	if d := read(alice); d.Binding != nil || d.Consent.Consent {
		t.Fatal(d)
	}
	actor = bob
	post(h.Bind, "bind", strings.Replace(bind(id), "true", "false", 1), uuid.NewString(), 403, "FORBIDDEN")
	post(h.Bind, "bind", bind(uuid.NewString()), uuid.NewString(), 404, "INVALID_ATTRIBUTION")
	post(h.Bind, "bind", `{"consent":true,"arrivalId":null}`, uuid.NewString(), 422, "INVALID_REQUEST")
	now = now.Add(l18.AttributionWindow + time.Second)
	var replay l18.Arrival
	if json.Unmarshal(post(h.Click, arrival, link, id, 200, ""), &replay) != nil || replay.ExpiresAt != now.Unix()-1 {
		t.Fatal("retry extended invite")
	}
	post(h.Bind, "bind", bind(id), uuid.NewString(), 410, "INVITE_EXPIRED")
	if d := read(bob); d.Binding != nil || d.Consent.Consent {
		t.Fatal(d)
	}
	actor = ""
	next := uuid.NewString()
	post(h.Click, arrival, link, next, 200, "")
	actor = bob
	// A prior authenticated click is not an acceptance.
	other := "0x" + strings.Repeat("1", 40)
	second := issue(other)
	actor = bob
	post(h.Click, "click", strings.Replace(second, "}", `,"consent":true}`, 1), uuid.NewString(), 200, "")
	request := uuid.NewString()
	for i := 0; i < 2; i++ {
		var b l18.Binding
		if json.Unmarshal(post(h.Bind, "bind", bind(next), request, 200, ""), &b) != nil || b.Campaign != "referral" || b.Referrer != alice || b.Beneficiary != bob || b.Attribution != "referred" {
			t.Fatal(b)
		}
	}
	if d := read(alice); d.Clicks != 2 || d.BoundAccounts != 1 || d.QualifiedActions != 0 {
		t.Fatal(d)
	}
	actor = other
	post(h.Bind, "bind", bind(next), uuid.NewString(), 409, "IDEMPOTENCY_CONFLICT")
	actor = ""
	post(h.Click, arrival, second, next, 409, "IDEMPOTENCY_CONFLICT")
	secondID := uuid.NewString()
	post(h.Click, arrival, second, secondID, 200, "")
	actor = bob
	post(h.Bind, "bind", bind(secondID), uuid.NewString(), 409, "ALREADY_BOUND")
	if d := read(bob); d.Binding == nil || d.Binding.Referrer != alice || !d.Consent.Consent {
		t.Fatal(d)
	}
	if d := read(other); d.BoundAccounts != 0 || d.Binding != nil || d.Consent.Consent {
		t.Fatal(d)
	}
	var claims int
	if err := s.pool.QueryRow(context.Background(), `SELECT count(*) FROM pnl.l18_bindings`).Scan(&claims); err != nil || claims != 1 {
		t.Fatal(claims, err)
	}

	limited := h.WithArrivalLimit(sharedhttp.RateLimitOptions{Max: 1, Window: time.Minute})
	post(limited.Click, arrival, link, id, 200, "")
	post(limited.Click, arrival, link, id, 429, "RATE_LIMITED")
	post(limited.Click, arrival, second, secondID, 200, "")
}
