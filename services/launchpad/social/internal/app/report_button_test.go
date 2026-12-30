package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/media/social/internal/fanout"
	"github.com/Sidiora-Technologies/KindleLaunch/media/social/internal/safety"
	"github.com/Sidiora-Technologies/KindleLaunch/media/social/internal/social"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type reportFixture struct {
	t                      *testing.T
	store                  *safety.Store
	chat                   *fanout.DurableStore
	api                    http.Handler
	pool, conv, id, sender string
}

func reportWallet(n int) string { return fmt.Sprintf("0x%040x", n) }
func reportUser(n int) safety.Principal {
	return safety.Principal{Wallet: reportWallet(n), SessionID: uuid.NewString(), Role: "participant", Expires: time.Now().Add(time.Hour)}
}

func (f reportFixture) mod() safety.Principal {
	p := reportUser(1000)
	p.Role = "room_moderator"
	p.Pools = []string{f.pool}
	return p
}

func newReportFixture(t *testing.T) reportFixture {
	t.Helper()
	return reportFixtureFor(t, newPlatformHarness(t))
}

func reportFixtureFor(t *testing.T, h *platformHarness) reportFixture {
	cfg, err := pgxpool.ParseConfig(h.db.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = "chat,public"
	db, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	var level string
	if err := db.QueryRow(context.Background(), "SHOW default_transaction_isolation").Scan(&level); err != nil || level != "read committed" {
		t.Fatalf("default isolation %q: %v", level, err)
	}
	t.Log("default_transaction_isolation", level)
	store := &safety.Store{DB: db, Targets: socialTargetResolver{pool: db}}
	router := chi.NewRouter()
	social.RegisterSafetyRoutes(router, store, nil)
	// Preserve the platform's history callbacks while isolating membership fixtures.
	chat := *h.app.dev.Chat
	chat.Pool = db
	chat.ReadPolicy = nil
	return reportFixture{t: t, store: store, api: router, chat: &chat, sender: reportWallet(0xab)}
}

func (f reportFixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.store.DB.Exec(context.Background(), sql, args...); err != nil {
		f.t.Fatal(err)
	}
}

func (f reportFixture) seed(n int, dm bool) reportFixture {
	f.t.Helper()
	f.id = uuid.NewString()
	f.pool = reportWallet(10000 + n)
	kind := "pool"
	f.conv = "pool:" + f.pool
	if dm {
		kind = "dm"
		f.pool = ""
		f.conv = uuid.NewString()
	}
	f.exec("INSERT INTO chat_conversations(id,kind,next_sequence) VALUES($1,$2,1)", f.conv, kind)
	f.exec("INSERT INTO chat_messages(id,conversation_id,sender,client_id,content,sequence,created_at) VALUES($1,$2,$3,$1,'fixture',1,now())", f.id, f.conv, f.sender)
	for _, id := range []int{1, 2, 3, 4, 0xab} {
		f.exec("INSERT INTO chat_members(conversation_id,wallet) VALUES($1,$2)", f.conv, reportWallet(id))
	}
	return f
}

func (f reportFixture) call(p safety.Principal, method, path, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	f.api.ServeHTTP(w, r.WithContext(safety.WithPrincipal(r.Context(), p)))
	return w
}

func (f reportFixture) send(n int, category string) *httptest.ResponseRecorder {
	body := fmt.Sprintf(`{"targetType":"message","targetId":%q,"category":%q,"description":""}`, f.id, category)
	return f.call(reportUser(n), "POST", "/v2/safety/reports", body)
}

func (f reportFixture) report(n int) string {
	f.t.Helper()
	w := f.send(n, "scam_or_phishing")
	var reply map[string]any
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &reply) != nil || reply["TargetID"] != f.id {
		f.t.Fatalf("report status %d or mismatched target", w.Code)
	}
	for _, key := range []string{"ReportCount", "Text", "Sender", "Reporter"} {
		if _, ok := reply[key]; ok {
			f.t.Fatalf("report exposed %s", key)
		}
	}
	id, ok := reply["ID"].(string)
	if !ok || id == "" {
		f.t.Fatal("case ID missing")
	}
	return id
}

func (f reportFixture) change(id, state string, version int) {
	f.t.Helper()
	body := fmt.Sprintf(`{"status":%q,"expected_revision":%d,"reason":"review","policy_version":"v1"}`, state, version)
	w := f.call(f.mod(), "PATCH", "/v2/safety/cases/"+id, body)
	if w.Code != 200 {
		f.t.Fatalf("transition to %s: %d", state, w.Code)
	}
}

func (f reportFixture) count(want int, sql string, args ...any) {
	f.t.Helper()
	var got int
	if err := f.store.DB.QueryRow(context.Background(), sql, args...).Scan(&got); err != nil || got != want {
		f.t.Fatalf("count got %d want %d: %v", got, want, err)
	}
}

func (f reportFixture) visibility(status string, revision int64) safety.Visibility {
	f.t.Helper()
	v, err := f.store.Visibility(context.Background(), "message", f.id)
	if revision == 0 {
		if !errors.Is(err, pgx.ErrNoRows) {
			f.t.Fatalf("unexpected visibility %q: %v", v.Status, err)
		}
	} else if err != nil || v.Status != status || v.Revision != revision {
		f.t.Fatalf("visibility %q rev %d want %q rev %d: %v", v.Status, v.Revision, status, revision, err)
	}
	f.count(int(revision), "SELECT count(*) FROM safety_outbox WHERE kind='visibility_changed' AND entity_id=$1", "message:"+f.id)
	f.count(int(revision), `SELECT count(*) FROM safety_actions a JOIN safety_cases c ON c.id=a.case_id WHERE c.target_id=$1 AND a.kind IN ('visibility_removed','visibility_restored')`, f.id)
	return v
}

func (f reportFixture) threshold() {
	f.t.Helper()
	v := f.visibility("removed", 1)
	f.count(1, `SELECT count(*) FROM safety_actions WHERE case_id=$1 AND kind='visibility_removed' AND actor='system:report-threshold' AND policy_version='report-threshold-v1' AND revision=1`, v.CaseID)
	f.count(1, `SELECT count(*) FROM safety_outbox WHERE entity_id=$1 AND kind='visibility_changed' AND revision=1 AND payload->>'status'='removed' AND payload->>'caseId'=$2`, "message:"+f.id, v.CaseID)
}

func (f reportFixture) history(viewer int, marked, deleted bool) {
	f.t.Helper()
	page, err := f.chat.History(context.Background(), reportWallet(viewer), f.conv, "", 10)
	if err != nil || len(page.Messages) != 1 {
		f.t.Fatalf("history rows %d: %v", len(page.Messages), err)
	}
	raw, err := json.Marshal(page.Messages[0])
	var row map[string]any
	if err != nil || json.Unmarshal(raw, &row) != nil {
		f.t.Fatal("invalid history")
	}
	marker, present := row["reported_by_viewer"]
	if present != marked || (present && marker != true) {
		f.t.Fatalf("viewer marker presence %v want %v", present, marked)
	}
	f.checkBody(row, deleted)
}

func (f reportFixture) checkBody(row map[string]any, deleted bool) {
	f.t.Helper()
	content := "fixture"
	if deleted {
		content = ""
	}
	if row["id"] != f.id || row["deleted"] != deleted || row["content"] != content {
		f.t.Fatal("message identity, visibility or content differs")
	}
}

// Apply the real visibility event twice to check replay and the live payload.
func (f reportFixture) project(status string, rev int64) {
	f.t.Helper()
	v := f.visibility(status, rev)
	ctx := context.Background()
	r := &socialConnectedRuntime{pool: f.store.DB, chat: f.chat}
	for i := 0; i < 2; i++ {
		err := pgx.BeginFunc(ctx, f.store.DB, func(tx pgx.Tx) error { return r.applyVisibilityOverlay(ctx, tx, v) })
		if err != nil {
			f.t.Fatal(err)
		}
	}
	f.count(int(rev), "SELECT count(*) FROM chat_outbox WHERE message_id=$1", f.id)
	var raw []byte
	if err := f.store.DB.QueryRow(ctx, "SELECT payload FROM chat_outbox WHERE message_id=$1 AND revision=$2", f.id, rev+1).Scan(&raw); err != nil {
		f.t.Fatal(err)
	}
	var row map[string]any
	if err := json.Unmarshal(raw, &row); err != nil {
		f.t.Fatal(err)
	}
	if _, ok := row["reported_by_viewer"]; ok {
		f.t.Fatal("viewer marker in shared event")
	}
	f.checkBody(row, status == "removed")
}

func checkReportThresholdAndReplay(t *testing.T, root reportFixture) {
	f := root.seed(1, false)
	id := f.report(1)
	for _, reason := range []string{"other", "scam_or_phishing", "other"} {
		w := f.send(1, reason)
		var result safety.Case
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.ID != id {
			t.Fatal("duplicate returned a different case")
		}
	}
	f.count(1, "SELECT count(*) FROM safety_cases")
	f.count(1, "SELECT count(*) FROM safety_cases WHERE category='scam_or_phishing' AND description=''")
	f.visibility("", 0)
	f.report(0xab)
	f.report(2)
	f.change(id, "triaged", 1)
	f.visibility("", 0)
	f.history(4, false, false)
	third := f.report(3)
	f.threshold()
	f.project("removed", 1)
	f.history(4, false, true)
	f.change(id, "dismissed", 2)
	f.project("restored", 2)
	f.history(1, true, false)
	f.history(2, true, false)
	f.history(4, false, false)
	f.report(4)
	f.visibility("restored", 2)
	f.change(third, "dismissed", 1)
	f.visibility("restored", 2)
}

func checkReportConcurrent(t *testing.T, root reportFixture) {
	base := root
	for i := 0; i < 20; i++ {
		f := base.seed(i, false)
		start := make(chan struct{})
		codes := make(chan int, 3)
		for n := 1; n <= 3; n++ {
			go func(n int) { <-start; codes <- f.send(n, "other").Code }(n)
		}
		close(start)
		for n := 0; n < 3; n++ {
			if status := <-codes; status != 200 {
				t.Errorf("round %d HTTP %d", i, status)
			}
		}
		f.count(3, "SELECT count(DISTINCT reporter) FROM safety_cases WHERE target_id=$1", f.id)
		f.threshold()
	}
}

func checkReportRateLimit(t *testing.T, root reportFixture) {
	base := root
	first := base.seed(0, false)
	id := first.report(1)
	for n := 1; n < 20; n++ {
		base.seed(n, false).report(1)
	}
	last := base.seed(20, false)
	w := last.send(1, "other")
	retry, err := strconv.Atoi(w.Header().Get("Retry-After"))
	if w.Code != 429 || err != nil || retry < 1 || retry > 3600 {
		t.Fatalf("21st report status %d, retry %d", w.Code, retry)
	}
	if first.report(1) != id {
		t.Fatal("repeat at limit changed case")
	}
	last.count(20, "SELECT count(*) FROM safety_cases")
	last.count(0, "SELECT count(*) FROM safety_actions")
	last.count(0, "SELECT count(*) FROM safety_outbox")
	last.count(0, "SELECT count(*) FROM safety_visibility")
	last.report(2)
	first.exec("UPDATE safety_cases SET created_at=now()-interval '61 minutes' WHERE id=$1", id)
	last.report(1)
	last.visibility("", 0)
}

func checkReportDecisions(t *testing.T, root reportFixture) {
	base := root
	t.Run("one report actioned", func(t *testing.T) {
		f := base
		f.t = t
		f = f.seed(1, false)
		id := f.report(1)
		f.change(id, "actioned", 1)
		f.project("removed", 1)
		f.history(4, false, true)
		f.count(1, "SELECT count(*) FROM safety_actions WHERE actor=$1 AND case_id=$2 AND kind='visibility_removed'", f.mod().Wallet, id)
	})
	t.Run("dismiss then action", func(t *testing.T) {
		f := base
		f.t = t
		f = f.seed(2, false)
		one := f.report(1)
		f.report(2)
		f.report(3)
		f.threshold()
		f.change(one, "dismissed", 1)
		f.visibility("restored", 2)
		fourth := f.report(4)
		f.change(fourth, "actioned", 1)
		f.visibility("removed", 3)
		f.history(4, true, true)
	})
	t.Run("threshold with another action", func(t *testing.T) {
		f := base
		f.t = t
		f = f.seed(3, false)
		one, two := f.report(1), f.report(2)
		f.report(3)
		f.threshold()
		f.change(one, "actioned", 1)
		f.change(two, "dismissed", 1)
		f.visibility("removed", 1)
	})
	t.Run("manual removal stands", func(t *testing.T) {
		f := base
		f.t = t
		f = f.seed(4, false)
		id := f.report(1)
		if _, err := f.store.SetVisibility(safety.WithPrincipal(context.Background(), f.mod()), id, 0, "removed", "manual"); err != nil {
			t.Fatal(err)
		}
		f.report(2)
		f.report(3)
		f.report(4)
		f.change(id, "dismissed", 1)
		f.visibility("removed", 1)
	})
	t.Run("banned sender", func(t *testing.T) {
		f := base
		f.t = t
		f = f.seed(5, false)
		id := f.report(1)
		f.report(2)
		f.report(3)
		f.threshold()
		if _, err := f.store.Ban(safety.WithPrincipal(context.Background(), f.mod()), safety.BanCommand{Wallet: f.sender, Scope: "pool", Resource: f.pool, Reason: "test", PolicyVersion: "v1"}); err != nil {
			t.Fatal(err)
		}
		f.change(id, "dismissed", 1)
		f.visibility("removed", 1)
	})
}

func checkReportPrivateAndUnknown(t *testing.T, root reportFixture) {
	f := root.seed(1, true)
	unknown := f
	unknown.id = uuid.NewString()
	a, b := f.send(5, "other"), unknown.send(5, "other")
	if a.Code != 503 || b.Code != 503 || a.Body.String() != b.Body.String() {
		t.Fatalf("unresolved reports differ: %d %d", a.Code, b.Code)
	}
	f.count(0, "SELECT count(*) FROM safety_cases")
	id := f.report(1)
	f.report(2)
	f.report(3)
	f.visibility("", 0)
	f.history(1, false, false)
	p := reportUser(1001)
	p.Role = "global_administrator"
	p.StepUp = time.Now().Add(-time.Second)
	w := f.call(p, "PATCH", "/v2/safety/cases/"+id, `{"status":"actioned","expected_revision":1,"reason":"review","policy_version":"v1"}`)
	if w.Code != 200 {
		t.Fatalf("private transition status %d", w.Code)
	}
	f.visibility("", 0)
	f.history(2, false, false)
}

func checkReportMixedCaseAndEarlierCases(t *testing.T, root reportFixture) {
	base := root
	f := base.seed(1, false)
	upper := "0x" + strings.ToUpper(f.sender[2:])
	f.exec("UPDATE chat_messages SET sender=$1 WHERE id=$2", upper, f.id)
	f.exec(`INSERT INTO safety_cases(id,target_type,target_id,pool_id,affected_wallet,reporter,category,description) VALUES($1,'message',$2,$3,$4,$5,'other','')`, uuid.NewString(), f.id, f.pool, upper, f.sender)
	f.report(0xab)
	f.report(1)
	f.report(2)
	f.visibility("", 0)
	list := f.call(f.mod(), "GET", "/v2/safety/cases", "")
	var items []map[string]any
	if list.Code != 200 || json.Unmarshal(list.Body.Bytes(), &items) != nil || len(items) != 3 || items[0]["ReportCount"] != float64(2) {
		t.Fatal("mixed case sender counted")
	}
	f.report(3)
	f.threshold()
}

func checkReportExistingIntake(t *testing.T, root reportFixture) {
	f := root.seed(2, false)
	for i := 1; i <= 2; i++ {
		f.exec(`INSERT INTO chat.safety_cases(id,target_type,target_id,pool_id,affected_wallet,reporter,category,description) VALUES ($1,'message',$2,$3,$4,$5,'other','')`, uuid.NewString(), f.id, f.pool, f.sender, reportWallet(i))
	}
	f.report(3)
	f.threshold()
}

func checkReportModeratorScope(t *testing.T, root reportFixture) {
	f := root.seed(1, false)
	one := f.report(1)
	f.report(2)
	f.report(3)
	f.change(one, "triaged", 1)
	dm := f.seed(2, true)
	dm.report(2)
	cases := func(p safety.Principal, want int) []map[string]any {
		t.Helper()
		w := f.call(p, "GET", "/v2/safety/cases", "")
		var items []map[string]any
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &items) != nil || len(items) != want {
			t.Fatalf("list status %d, rows %d want %d", w.Code, len(items), want)
		}
		for _, row := range items {
			for _, key := range []string{"Reporter", "Description", "AffectedWallet", "reporter"} {
				if _, ok := row[key]; ok {
					t.Fatalf("unexpected %s", key)
				}
			}
			if row["Category"] != "scam_or_phishing" || row["CreatedAt"] == nil {
				t.Fatal("missing category or timestamp")
			}
			switch row["TargetID"] {
			case f.id:
				if row["Text"] != "fixture" || row["Sender"] != f.sender || row["ReportCount"] != float64(3) {
					t.Fatal("missing pool message or wrong active count")
				}
			case dm.id:
				if _, ok := row["Sender"]; ok {
					t.Fatal("private sender disclosed")
				}
				if _, ok := row["Text"]; ok {
					t.Fatal("private body disclosed")
				}
			default:
				t.Fatal("unrelated target")
			}
		}
		return items
	}
	if w := f.call(reportUser(1), "GET", "/v2/safety/cases", ""); w.Code != 403 {
		t.Fatal("participant could list")
	}
	other := f.mod()
	other.Pools = []string{reportWallet(999)}
	cases(other, 0)
	f.count(0, "SELECT count(*) FROM safety_actions WHERE kind='case_text_read'")
	cases(f.mod(), 3)
	f.count(1, "SELECT count(*) FROM safety_actions WHERE kind='case_text_read' AND actor=$1", f.mod().Wallet)
	reviewer := f.mod()
	reviewer.Role = "reviewer"
	cases(reviewer, 3)
	admin := reportUser(1001)
	admin.Role = "global_administrator"
	cases(admin, 4)
	f.count(3, "SELECT count(*) FROM safety_actions WHERE kind='case_text_read'")
	f.change(one, "dismissed", 2)
	w := f.call(f.mod(), "GET", "/v2/safety/cases?state=open", "")
	var items []map[string]any
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &items) != nil || len(items) != 2 {
		t.Fatal("open list")
	}
	for _, row := range items {
		if row["ReportCount"] != float64(2) {
			t.Fatal("dismissed report counted")
		}
	}
}

func checkReportAtomicFailure(t *testing.T, root reportFixture) {
	f := root.seed(1, false)
	id := f.report(1)
	f.report(2)
	f.exec("ALTER TABLE safety_outbox ADD CONSTRAINT reject_visibility CHECK(kind<>'visibility_changed') NOT VALID")
	if f.send(3, "other").Code == 200 {
		t.Fatal("visibility event failure was acknowledged")
	}
	f.count(2, "SELECT count(*) FROM safety_cases")
	f.visibility("", 0)
	f.exec("ALTER TABLE safety_outbox DROP CONSTRAINT reject_visibility")
	f.report(3)
	f.threshold()
	f.exec("ALTER TABLE safety_outbox ADD CONSTRAINT reject_visibility CHECK(kind<>'visibility_changed') NOT VALID")
	w := f.call(f.mod(), "PATCH", "/v2/safety/cases/"+id, `{"status":"dismissed","expected_revision":1,"reason":"review","policy_version":"v1"}`)
	if w.Code == 200 {
		t.Fatal("failed restoration acknowledged")
	}
	f.exec("ALTER TABLE safety_outbox DROP CONSTRAINT reject_visibility")
	f.count(1, "SELECT count(*) FROM safety_cases WHERE id=$1 AND state='open' AND revision=1", id)
	f.threshold()
}

func checkReportEmptyOrDeleted(t *testing.T, root reportFixture) {
	f := root.seed(1, false)
	f.report(1)
	f.exec("UPDATE chat_messages SET content='' WHERE id=$1", f.id)
	for _, deleted := range []bool{false, true} {
		if deleted {
			f.exec("UPDATE chat_messages SET deleted_at=now() WHERE id=$1", f.id)
		}
		w := f.call(f.mod(), "GET", "/v2/safety/cases", "")
		var items []map[string]any
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &items) != nil || len(items) != 1 || items[0]["TargetID"] != f.id || items[0]["Text"] != nil {
			t.Fatal("missing case or deleted content returned")
		}
	}
}

func checkReportAuditRefused(t *testing.T, root reportFixture) {
	f := root.seed(1, false)
	f.report(1)
	f.exec("ALTER TABLE safety_actions ADD CONSTRAINT reject_text CHECK(kind<>'case_text_read') NOT VALID")
	defer f.exec("ALTER TABLE safety_actions DROP CONSTRAINT reject_text")
	w := f.call(f.mod(), "GET", "/v2/safety/cases", "")
	if w.Code == 200 || strings.Contains(w.Body.String(), "fixture") || strings.Contains(w.Body.String(), f.sender) {
		t.Fatal("text released without audit")
	}
}

// Only this freshly bootstrapped, disposable coordinator database is used.
func TestReportButton(t *testing.T) {
	root := newReportFixture(t)
	for _, tc := range []struct {
		name string
		run  func(*testing.T, reportFixture)
	}{
		{"ThresholdAndReplay", checkReportThresholdAndReplay},
		{"Concurrent", checkReportConcurrent},
		{"RateLimit", checkReportRateLimit},
		{"Decisions", checkReportDecisions},
		{"PrivateAndUnknown", checkReportPrivateAndUnknown},
		{"MixedCaseAndEarlierCases", checkReportMixedCaseAndEarlierCases},
		{"ExistingIntake", checkReportExistingIntake},
		{"ModeratorScope", checkReportModeratorScope},
		{"AtomicFailure", checkReportAtomicFailure},
		{"EmptyOrDeleted", checkReportEmptyOrDeleted},
		{"AuditRefused", checkReportAuditRefused},
		{"WithheldText", checkReportWithheldText},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := root
			f.t = t
			f.exec("TRUNCATE safety_cases,safety_actions,safety_outbox,safety_visibility,safety_bans,safety_appeals,chat_conversations,chat_members,chat_messages,chat_outbox,interaction_feed_projection CASCADE")
			tc.run(t, f)
		})
	}
}

func TestReportButtonPlatform(t *testing.T) {
	h := newPlatformHarness(t)
	ctx := context.Background()
	id := uuid.NewString()
	conv := "pool:" + h.pool
	if _, err := h.dbConn.Exec(ctx, "INSERT INTO chat.chat_conversations(id,kind,next_sequence) VALUES($1,'pool',1)", conv); err != nil {
		t.Fatal(err)
	}
	if _, err := h.dbConn.Exec(ctx, "INSERT INTO chat.chat_messages(id,conversation_id,sender,client_id,content,sequence,created_at) VALUES($1,$2,$3,$1,'fixture',1,now())", id, conv, h.creator); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 3; i++ {
		token := uuid.NewString()
		wallet := reportWallet(i)
		h.wire.session("Bearer "+token, wallet)
		if _, err := h.dbConn.Exec(ctx, "INSERT INTO chat.chat_members(conversation_id,wallet) VALUES($1,$2)", conv, wallet); err != nil {
			t.Fatal(err)
		}
		res := h.do("POST", "/v2/safety/reports", "", map[string]any{"targetType": "message", "targetId": id, "category": "other", "description": ""}, bearer(token))
		if res.status != 200 {
			t.Fatalf("platform report %d HTTP %d", i, res.status)
		}
		var removed bool
		if err := h.dbConn.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM chat.safety_visibility WHERE target_type='message' AND target_id=$1 AND status='removed')", id).Scan(&removed); err != nil || removed != (i == 3) {
			t.Fatalf("after %d reports removed=%v err=%v", i, removed, err)
		}
	}
}

func checkReportWithheldText(t *testing.T, root reportFixture) {
	f := root.seed(1, false)
	w := f.send(1, "sexual_or_child_danger")
	var result safety.Case
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
		t.Fatal("first report")
	}
	check := func(want int, other string) {
		t.Helper()
		page := f.call(f.mod(), "GET", "/v2/safety/cases", "")
		var items []map[string]any
		if page.Code != 200 || json.Unmarshal(page.Body.Bytes(), &items) != nil || len(items) != want {
			t.Fatal("list size")
		}
		seen := false
		for _, row := range items {
			if row["TargetID"] == f.id {
				if row["Text"] != nil || row["Sender"] != f.sender || row["Category"] == nil || row["CreatedAt"] == nil || row["ReportCount"] == nil {
					t.Fatal("withheld text or metadata incorrect")
				}
			} else if other != "" && row["TargetID"] == other && row["Text"] == "ordinary" {
				seen = true
			} else {
				t.Fatal("unrelated item")
			}
		}
		if seen != (other != "") {
			t.Fatal("other message in same pool missing")
		}
	}
	check(1, "")
	f.history(4, false, false)
	f.history(1, true, false)
	f.report(2)
	check(2, "")
	f.change(result.ID, "dismissed", 1)
	check(2, "")
	f.count(0, "SELECT count(*) FROM safety_actions WHERE kind='case_text_read'")
	other := f
	other.id = uuid.NewString()
	f.exec("INSERT INTO chat_messages(id,conversation_id,sender,client_id,content,sequence,created_at) VALUES($1,$2,$3,$1,'ordinary',2,now())", other.id, f.conv, f.sender)
	other.report(3)
	check(3, other.id)
	f.count(1, "SELECT count(*) FROM safety_actions WHERE kind='case_text_read'")
}

// Seed and inspect through the fixture owner. Only the runtime login handles
// the reports, the decisions and the list, including the concurrent retries.
func TestReportButtonRaise(t *testing.T) {
	h := newPlatformHarness(t)
	root := reportFixtureFor(t, h)
	cfg, err := pgxpool.ParseConfig(h.db.Runtimes["chat_runtime"].DSN)
	if err != nil {
		t.Fatal("runtime config")
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = "chat,public"
	db, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal("runtime pool")
	}
	t.Cleanup(db.Close)
	var limited bool
	if err = db.QueryRow(context.Background(), `SELECT has_column_privilege(current_user,'chat.safety_cases','revision','UPDATE') AND NOT has_column_privilege(current_user,'chat.safety_cases','category','UPDATE')`).Scan(&limited); err != nil || !limited {
		t.Fatal("runtime role or column rights differ")
	}
	store := &safety.Store{DB: db, Targets: socialTargetResolver{pool: db}}
	router := chi.NewRouter()
	social.RegisterSafetyRoutes(router, store, nil)
	root.api = router
	const ordinary = "scam_or_phishing"
	const threat = "abuse_or_threats"
	const danger = "sexual_or_child_danger"
	scenario := func(name string, run func(*testing.T, reportFixture)) {
		t.Run(name, func(t *testing.T) {
			f := root
			f.t = t
			f.exec("TRUNCATE safety_cases,safety_actions,safety_outbox,safety_visibility,chat_conversations,chat_members,chat_messages CASCADE")
			run(t, f.seed(1, false))
		})
	}
	for _, step := range []struct {
		name, first, second, want string
		revision                  int64
	}{
		{"OrdinaryChild", ordinary, danger, danger, 2}, {"ChildOrdinary", danger, ordinary, danger, 1},
		{"ChildTwice", danger, danger, danger, 1}, {"ThreatOrdinary", threat, ordinary, threat, 1},
		{"OrdinaryThreat", ordinary, threat, threat, 2},
	} {
		scenario(step.name, func(t *testing.T, f reportFixture) {
			first := f.send(1, step.first)
			if first.Code != 200 {
				t.Fatal("initial status", first.Code)
			}
			// Discard the first answer and retry with the same target and reporter.
			id := f.confirmReason(step.second, step.want, step.revision)
			f.count(1, "SELECT count(*) FROM safety_cases WHERE id=$1 AND category=$2 AND state='open' AND revision=$3", id, step.first, step.revision)
			f.count(1, "SELECT count(*) FROM safety_cases")
			f.count(int(step.revision-1), "SELECT count(*) FROM safety_actions WHERE case_id=$1 AND kind='report_raised' AND reason=$2 AND revision=$3 AND actor='system:report-raise'", id, step.want, step.revision)
			f.checkReasonList(id, step.want, 1)
		})
	}
	for _, state := range []string{"dismissed", "triaged", "actioned"} {
		scenario(state, func(t *testing.T, f reportFixture) {
			id := f.report(1)
			f.change(id, state, 1)
			if f.confirmReason(danger, danger, 3) != id {
				t.Fatal("changed case")
			}
			f.count(1, "SELECT count(*) FROM safety_cases WHERE id=$1 AND state='open' AND revision=3", id)
			f.count(1, "SELECT count(*) FROM safety_outbox WHERE kind='case_changed' AND entity_id=$1 AND revision=3", id)
			f.checkReasonList(id, danger, 1)
		})
	}
	scenario("TwoRaises", func(t *testing.T, f reportFixture) {
		id := f.report(1)
		for i, reason := range []string{threat, danger} {
			rev := int64(i + 2)
			if f.confirmReason(reason, reason, rev) != id {
				t.Fatal("changed case")
			}
			f.count(1, "SELECT count(*) FROM safety_actions WHERE case_id=$1 AND kind='report_raised' AND revision=$2 AND reason=$3", id, rev, reason)
			f.count(1, "SELECT count(*) FROM safety_outbox WHERE kind='case_changed' AND entity_id=$1 AND revision=$2", id, rev)
			w := f.call(f.mod(), "PATCH", "/v2/safety/cases/"+id, fmt.Sprintf(`{"status":"dismissed","expected_revision":%d,"reason":"review","policy_version":"v1"}`, rev-1))
			if w.Code != 409 {
				t.Fatalf("stale decision status %d", w.Code)
			}
			f.checkReasonList(id, reason, 1)
		}
		f.confirmReason(threat, danger, 3)
		f.confirmReason(ordinary, danger, 3)
		f.count(2, "SELECT count(*) FROM safety_actions WHERE kind='report_raised'")
	})
	scenario("MaskedAndCountedOnce", func(t *testing.T, f reportFixture) {
		id := f.report(1)
		f.report(2)
		f.confirmReason(danger, danger, 2)
		f.confirmReason(threat, danger, 2)
		f.checkReasonList(id, danger, 2)
		f.visibility("", 0)
		f.report(3)
		f.threshold()
		f.change(id, "dismissed", 2)
		f.visibility("restored", 2)
	})
	scenario("AtLimit", func(t *testing.T, f reportFixture) {
		f.report(1)
		for n := 2; n <= 20; n++ {
			f.seed(n, false).report(1)
		}
		if w := f.seed(21, false).send(1, ordinary); w.Code != 429 {
			t.Fatal("missing report limit", w.Code)
		}
		f.confirmReason(danger, danger, 2)
		f.count(20, "SELECT count(*) FROM safety_cases")
	})
	scenario("RaiseRollback", func(t *testing.T, f reportFixture) {
		id := f.report(1)
		f.exec("ALTER TABLE safety_outbox ADD CONSTRAINT reject_raise CHECK(kind<>'case_changed') NOT VALID")
		defer f.exec("ALTER TABLE safety_outbox DROP CONSTRAINT reject_raise")
		if w := f.send(1, danger); w.Code == 200 {
			t.Fatal("failed alert acknowledged")
		}
		f.count(1, "SELECT count(*) FROM safety_cases WHERE id=$1 AND revision=1 AND state='open'", id)
		f.count(0, "SELECT count(*) FROM safety_actions WHERE kind='report_raised'")
	})
	for _, mixed := range []bool{false, true} {
		scenario(fmt.Sprintf("ConcurrentMixed%t", mixed), func(t *testing.T, f reportFixture) {
			reasons := []string{danger, danger}
			if mixed {
				reasons[0] = ordinary
			} else {
				f.report(1)
			}
			start := make(chan struct{})
			results := make(chan int, 2)
			for _, reason := range reasons {
				go func(reason string) { <-start; results <- f.send(1, reason).Code }(reason)
			}
			close(start)
			for range reasons {
				if status := <-results; status != 200 {
					t.Errorf("concurrent status %d", status)
				}
			}
			f.count(1, "SELECT count(*) FROM safety_cases")
			f.count(1, `SELECT count(*) FROM safety_cases c WHERE (c.category=$1 AND c.revision=1) OR (c.category=$2 AND c.revision=2 AND EXISTS(SELECT 1 FROM safety_actions a WHERE a.case_id=c.id AND a.kind='report_raised' AND a.reason=$1 AND a.revision=2))`, danger, ordinary)
			if !mixed {
				f.count(1, "SELECT count(*) FROM safety_actions WHERE kind='report_raised'")
			}
		})
	}
}

func (f reportFixture) confirmReason(sent, want string, rev int64) string {
	f.t.Helper()
	w := f.send(1, sent)
	var row map[string]any
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &row) != nil || row["TargetID"] != f.id || row["category"] != want || row["Revision"] != float64(rev) || row["State"] != "open" {
		f.t.Fatalf("effective reason or revision after %s, status %d, want %s rev %d", sent, w.Code, want, rev)
	}
	id, _ := row["ID"].(string)
	if id == "" {
		f.t.Fatal("missing case id")
	}
	return id
}

func (f reportFixture) checkReasonList(id, want string, count int) {
	f.t.Helper()
	w := f.call(f.mod(), "GET", "/v2/safety/cases", "")
	var rows []map[string]any
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &rows) != nil || len(rows) != count {
		f.t.Fatalf("list rows %d status %d", len(rows), w.Code)
	}
	seen := false
	for _, row := range rows {
		if row["ID"] == id {
			seen = true
			if row["Category"] != want {
				f.t.Fatal("effective category missing")
			}
		}
		if row["ReportCount"] != float64(count) || (want == "sexual_or_child_danger" && row["Text"] != nil) || (want != "sexual_or_child_danger" && row["Text"] != "fixture") {
			f.t.Fatal("list count or text masking")
		}
	}
	if !seen {
		f.t.Fatal("case absent")
	}
}
