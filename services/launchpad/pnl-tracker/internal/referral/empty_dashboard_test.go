package referral

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l18"
)

func TestDashboardWithoutCampaign(t *testing.T) {
	h, err := NewHTTP(nil, func(*http.Request) (l18.Actor, error) {
		return l18.Actor{Wallet: "0x1111111111111111111111111111111111111111"}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodGet, "/v2/me/referrals", nil)
	w := httptest.NewRecorder()
	h.Dashboard(w, r)
	var data l18.ReferralDashboard
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &data) != nil || data.Campaign != "" || data.Code != nil || data.EligibleRaw != "0" || data.Settlement.Available {
		t.Fatal(w.Code, w.Body.String())
	}
	h.Authenticate = func(*http.Request) (l18.Actor, error) { return l18.Actor{}, l18.ErrUnauthorized }
	w = httptest.NewRecorder()
	h.Dashboard(w, r)
	if w.Code != 403 {
		t.Fatal(w.Code)
	}
}
