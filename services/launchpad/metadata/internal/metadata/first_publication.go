package metadata

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	sharedauth "github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var errAlreadyPublished = errors.New("metadata already published")
var errSessionExpired = errors.New("creator session expired")

// PublicationSessionFailure preserves the publication error contract even
// when identity rejects the request before it reaches the route handler.
func PublicationSessionFailure(w http.ResponseWriter, r *http.Request, err error) bool {
	if r.Method != http.MethodPost || !strings.HasPrefix(r.URL.Path, "/v3/tokens/") || !strings.HasSuffix(r.URL.Path, "/metadata-publications") {
		return false
	}
	var upstream *sharedauth.IdentityAuthorityError
	if !errors.Is(err, sharedauth.ErrScopeDenied) || (errors.As(err, &upstream) && (upstream.Status >= 500 || upstream.Status == 429)) {
		v2Error(w, 503, metadataUnavailableQuality)
	} else if r.Header.Get("Authorization") == "" {
		v2Error(w, 403, "session_required")
	} else {
		v2Error(w, 401, "session_expired")
	}
	return true
}

// Use the same admission lock as signed publications. An accepted intent
// reserves the first revision even while its worker is pending.
func (s PublicationService) firstPublication(r *http.Request, tx pgx.Tx, identity V2CanonicalIdentity, principal sharedauth.IdentityPrincipal, b PublicationBody, raw []byte) ([]byte, error) {
	ctx := r.Context()
	store := s.Media.Metadata.Store
	token := identity.Token.Address
	if !publicationUUID(r.Header.Get("X-Request-ID")) || r.URL.RawQuery != "" || r.URL.RawPath != "" || r.URL.Path != "/v3/tokens/"+token+"/metadata-publications" {
		return nil, ErrValidation
	}
	if _, e := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", store.Schema+":publication-admission"); e != nil {
		return nil, e
	}
	now := time.Now()
	if principal.Validate(now) != nil {
		return nil, errSessionExpired
	}
	var prior, response []byte
	var priorToken, priorCreator string
	e := tx.QueryRow(ctx, "SELECT token,creator,body,admission_response FROM "+store.table("metadata_publication_intents_v3")+" WHERE operation=$1", b.OperationID).Scan(&priorToken, &priorCreator, &prior, &response)
	if e == nil {
		if priorToken != token || priorCreator != principal.Wallet || !bytes.Equal(prior, raw) {
			return nil, ErrConflict
		}
		return response, nil
	}
	if !errors.Is(e, pgx.ErrNoRows) {
		return nil, e
	}
	var reserved bool
	if e = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+store.table("metadata_publication_intents_v3")+" WHERE token=$1) OR EXISTS(SELECT 1 FROM "+store.table("v2_documents")+" WHERE pool=$2 AND revision>0)", token, identity.PoolAddress).Scan(&reserved); e != nil {
		return nil, e
	}
	if reserved {
		return nil, errAlreadyPublished
	}
	_, patch, e := ParsePublicationBody(raw)
	if e != nil || patch.ExpectedRevision != "0" {
		return nil, ErrForbidden
	}

	// The server binds the verified session to the exact ledger operation.
	// No client-provided envelope or nonce can enter this path.
	env := sharedauth.OperationEnvelope{Version: 2, ChainID: "125", Environment: s.Operations.Ledger.Environment, Actor: identity.Creator, Action: PublicationAction, Method: http.MethodPost, Path: r.URL.Path, BodyHash: publicationHash(raw), Nonce: publicationHash([]byte(uuid.NewString())), IssuedAt: now.Unix(), ExpiresAt: now.Unix() + 60}
	req := sharedauth.OperationRequest{Envelope: env, Body: raw, Actor: env.Actor, Action: env.Action, Method: env.Method, Path: env.Path, RequestID: r.Header.Get("X-Request-ID"), PolicyVersion: "metadata-first-session-v3"}
	verify := func(_ context.Context, actor, statement, signature string) error {
		expected, err := env.Statement()
		if err != nil || statement != expected || signature != "" || actor != principal.Wallet || principal.Validate(time.Now()) != nil {
			return ErrForbidden
		}
		return nil
	}
	response, _, e = s.Operations.Ledger.ExecuteValidatedTx(ctx, tx, req, verify, func(ctx context.Context, tx pgx.Tx, validated []byte) ([]byte, error) {
		return s.admitInTx(ctx, tx, identity, principal, req, b, validated)
	})
	return response, e
}
