package metadata

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	sharedauth "github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type publicationSession struct{ principal sharedauth.IdentityPrincipal }

type editProof struct{ wallet, statement, signature string }

func (p *editProof) Verify(_ context.Context, wallet, statement, signature string) error {
	if p.signature == "" || *p != (editProof{wallet, statement, signature}) {
		return sharedauth.ErrScopeDenied
	}
	return nil
}

func (a *publicationSession) AuthenticateRequest(context.Context, *http.Request) (sharedauth.IdentityPrincipal, error) {
	return a.principal, nil
}
func (a *publicationSession) ConfirmTx(context.Context, pgx.Tx, sharedauth.IdentityPrincipal) (sharedauth.IdentityPrincipal, error) {
	return a.principal, nil
}
func (*publicationSession) ReadyFor(*pgxpool.Pool) bool { return true }

func TestSessionFirstPublication(t *testing.T) {
	ctx := context.Background()
	admin := edgePool(t, "")
	schema := edgeSchema(t, admin, "first_publication")
	pool := edgePool(t, schema+",pg_catalog")
	if err := EnsureDevelopmentConnectedSchema(ctx, pool, schema); err != nil {
		t.Fatal(err)
	}
	f := loadCreationFixture(t)
	stream := "paxeer125-canonical"
	index := edgeSchema(t, admin, "first_index")
	seedCanonical(t, admin, index, stream, f)
	store, err := NewProductionStore(pool, schema, mediaReadinessVerifier{})
	if err != nil {
		t.Fatal(err)
	}
	auth := &publicationSession{sharedauth.IdentityPrincipal{Wallet: f.Creator, AccountID: uuid.NewString(), SessionID: uuid.NewString(), ProofAt: time.Now(), AccessExpiresAt: time.Now().Add(time.Minute)}}
	media := ConnectedMedia{Identity: auth, Metadata: V2ContractHandlers{Store: store, Canonical: PostgresCanonicalSource{Schema: index, CanonicalStreamID: stream}}, Moderation: DevelopmentVisibility{}}
	ops := sharedauth.OperationAuthorizer{Ledger: sharedauth.Ledger{Pool: pool, Environment: "test", AuditKey: make([]byte, 32)}, Transport: sharedauth.OperationTransport{EnvelopeHeader: "X-Operation-Envelope", SignatureHeader: "X-Operation-Signature"}}
	proof := new(editProof)
	ops.Verifier = proof
	service, err := NewDevelopmentPublicationService(media, ops, auth)
	if err != nil {
		t.Fatal(err)
	}
	router := chi.NewRouter()
	service.RegisterRoutes(router)
	body := PublicationBody{OperationID: uuid.NewString(), DraftID: uuid.NewString(), CreationTxHash: f.TxHash, Metadata: json.RawMessage(`{"expectedRevision":"0","description":"First"}`), UploadRefs: []string{}}
	post := func(token string, b PublicationBody, status int, code string, extra ...string) string {
		t.Helper()
		raw, e := json.Marshal(b)
		if e != nil {
			t.Fatal(e)
		}
		r := httptest.NewRequest(http.MethodPost, "/v3/tokens/"+token+"/metadata-publications", bytes.NewReader(raw))
		r.Header.Set("Authorization", "Bearer "+uuid.NewString())
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Request-ID", uuid.NewString())
		r.Header.Set("Idempotency-Key", b.OperationID)
		for i := 0; i < len(extra); i += 2 {
			r.Header.Set(extra[i], extra[i+1])
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != status || !strings.Contains(w.Body.String(), code) {
			t.Fatalf("wanted %d %s, got %d %s", status, code, w.Code, w.Body.String())
		}
		var v struct{ Data json.RawMessage }
		if e = json.Unmarshal(w.Body.Bytes(), &v); e != nil {
			t.Fatal(e)
		}
		return string(v.Data)
	}
	other := "0x" + strings.Repeat("1", 40)
	auth.principal.Wallet = other
	post(f.Token, body, 403, "creator_mismatch")
	auth.principal.Wallet = f.Creator
	auth.principal.AccessExpiresAt = time.Now()
	post(f.Token, body, 401, "session_expired")
	auth.principal.AccessExpiresAt = time.Now().Add(time.Minute)
	post(other, body, 404, "coin_not_indexed")
	post(f.Token, body, 403, "", "X-Operation-Signature", "invalid")
	wrong := body
	wrong.CreationTxHash = "0x" + strings.Repeat("1", 64)
	post(f.Token, wrong, 403, "")
	first := post(f.Token, body, 200, "metadata_pending")
	changed := body
	changed.Metadata = json.RawMessage(`{"expectedRevision":"0","description":"Other"}`)
	post(f.Token, changed, 409, "")
	changed.OperationID = uuid.NewString()
	post(f.Token, changed, 409, "already_published")
	if n, e := service.RunPublicationBatch(ctx, 1); e != nil || n != 1 {
		t.Fatal(n, e)
	}
	var state string
	if err = pool.QueryRow(ctx, "SELECT state FROM metadata_publication_jobs_v3 WHERE operation=$1", body.OperationID).Scan(&state); err != nil || state != "published" {
		t.Fatal(err, state)
	}
	if post(f.Token, body, 200, "metadata_pending") != first {
		t.Fatal("replay changed admission")
	}
	changed.Metadata = json.RawMessage(`{"expectedRevision":"1","description":"Edit"}`)
	post(f.Token, changed, 409, "already_published")
	raw, err := json.Marshal(changed)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	env := sharedauth.OperationEnvelope{Version: 2, ChainID: "125", Environment: "test", Actor: f.Creator, Action: PublicationAction, Method: http.MethodPost, Path: "/v3/tokens/" + f.Token + "/metadata-publications", BodyHash: publicationHash(raw), Nonce: strings.Repeat("a", 64), IssuedAt: now, ExpiresAt: now + 60}
	statement, err := env.Statement()
	if err != nil {
		t.Fatal(err)
	}
	*proof = editProof{f.Creator, statement, uuid.NewString()}
	encoded, err := json.Marshal(env)
	if err != nil {
		t.Fatal(err)
	}
	header := base64.RawURLEncoding.EncodeToString(encoded)
	post(f.Token, changed, 403, "forbidden", "X-Operation-Envelope", header, "X-Operation-Signature", "invalid")
	post(f.Token, changed, 200, "metadata_pending", "X-Operation-Envelope", header, "X-Operation-Signature", proof.signature)
}

func TestPublicationSessionFailure(t *testing.T) {
	r := httptest.NewRequest(http.MethodPost, "/v3/tokens/token/metadata-publications", nil)
	for _, tc := range []struct {
		err    error
		code   string
		status int
	}{
		{sharedauth.ErrScopeDenied, "session_required", 403},
		{sharedauth.ErrScopeDenied, "session_expired", 401},
		{&sharedauth.IdentityAuthorityError{Status: 503}, metadataUnavailableQuality, 503},
		{context.DeadlineExceeded, metadataUnavailableQuality, 503},
	} {
		w := httptest.NewRecorder()
		if !PublicationSessionFailure(w, r, tc.err) || w.Code != tc.status || !strings.Contains(w.Body.String(), tc.code) {
			t.Fatalf("wanted %d %s, got %d %s", tc.status, tc.code, w.Code, w.Body.String())
		}
		r.Header.Set("Authorization", "Bearer "+uuid.NewString())
	}
	r.Method = http.MethodGet
	if PublicationSessionFailure(httptest.NewRecorder(), r, sharedauth.ErrScopeDenied) {
		t.Fatal("unexpected change to read authorization")
	}
}
