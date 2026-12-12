package auth

import (
	"context"
	"encoding/hex"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/accounts"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

// The platform's name in every text the gateway asks a wallet to sign or shows a user.
const brandWord = "incipio"

func requireNoOldBrand(t *testing.T, label, text string) {
	t.Helper()
	for _, old := range []string{"Sidiora", "sidiora", "KindleLaunch", "Kindle Launch"} {
		if strings.Contains(text, old) {
			t.Fatalf("%s still names %q: %q", label, old, text)
		}
	}
}

func TestSignInStatementNamesIncipio(t *testing.T) {
	login, err := Statement(loginOperation, "")
	if err != nil {
		t.Fatal(err)
	}
	if login != "Sign in to incipio." {
		t.Fatalf("login statement = %q", login)
	}
	account := "11111111-1111-4111-8111-111111111111"
	for purpose, want := range map[string]string{
		"link_wallet":            "Link this wallet to incipio account " + account + ".",
		"step_up:account.delete": "Authorize account deletion for incipio account " + account + ".",
		"step_up":                "Reauthenticate incipio account " + account + ".",
	} {
		got, err := Statement(purpose, account)
		if err != nil {
			t.Fatalf("%s: %v", purpose, err)
		}
		if got != want {
			t.Fatalf("%s statement = %q, want %q", purpose, got, want)
		}
		requireNoOldBrand(t, purpose, got)
	}
	now := time.Date(2026, 12, 12, 0, 0, 0, 0, time.UTC)
	message, err := BuildSIWE(Challenge{ChallengeID: account, Wallet: "0x1111111111111111111111111111111111111111", Nonce: strings.Repeat("a", 64), Domain: "kindle.test", URI: "https://kindle.test/auth", ChainID: "125", Purpose: loginOperation, IssuedAt: now, ExpiresAt: now.Add(5 * time.Minute)}, "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "\n\nSign in to incipio.\n\n") {
		t.Fatalf("signing bytes lack the statement: %q", message)
	}
	requireNoOldBrand(t, "login signing bytes", message)
}

type storedChallengeRow struct {
	values []any
	err    error
}

func (r storedChallengeRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	if len(dest) != len(r.values) {
		return errors.New("column count")
	}
	for i, value := range r.values {
		switch target := dest[i].(type) {
		case *string:
			*target = value.(string)
		case *[]byte:
			*target = value.([]byte)
		case *time.Time:
			*target = value.(time.Time)
		default:
			return errors.New("column type")
		}
	}
	return nil
}

type storedChallengeQuerier struct{ row storedChallengeRow }

func (q storedChallengeQuerier) QueryRow(context.Context, string, ...any) pgx.Row { return q.row }

// A challenge issued before the rename keeps the old statement in its stored signing bytes. Verification
// reads those bytes and their digest, never the current statement, so it stays valid until it expires.
func TestChallengeIssuedWithTheOldStatementVerifiesUntilItExpires(t *testing.T) {
	key, err := crypto.HexToECDSA("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
	if err != nil {
		t.Fatal(err)
	}
	wallet := strings.ToLower(crypto.PubkeyToAddress(key.PublicKey).Hex())
	issued := time.Date(2026, 12, 12, 0, 0, 0, 0, time.UTC)
	id := "22222222-2222-4222-8222-222222222222"
	current, err := BuildSIWE(Challenge{ChallengeID: id, Wallet: wallet, Nonce: strings.Repeat("b", 64), Domain: "kindle.test", URI: "https://kindle.test/auth", ChainID: "125", Purpose: loginOperation, IssuedAt: issued, ExpiresAt: issued.Add(5 * time.Minute)}, "")
	if err != nil {
		t.Fatal(err)
	}
	old := strings.Replace(current, "Sign in to incipio.", "Sign in to Sidiora.", 1)
	if old == current {
		t.Fatal("old statement fixture unchanged")
	}
	signature, err := crypto.Sign(accounts.TextHash([]byte(old)), key)
	if err != nil {
		t.Fatal(err)
	}
	signature[64] += 27
	proof := WalletProof{Kind: eoaEIP191Method, Wallet: wallet, Signature: "0x" + hex.EncodeToString(signature)}
	expires := issued.Add(5 * time.Minute)
	q := storedChallengeQuerier{storedChallengeRow{values: []any{wallet, old, digest(old), loginOperation, "kindle.test", "https://kindle.test/auth", "", "", "", expires}}}
	clock := issued.Add(4 * time.Minute)
	s := &Identity{domain: "kindle.test", uri: "https://kindle.test/auth", verifier: realEOA{}, now: func() time.Time { return clock }, observe: func(string) {}}
	record, err := s.verifyChallengeWith(context.Background(), q, id, proof, loginOperation, "", "", "")
	if err != nil {
		t.Fatalf("challenge issued with the old statement refused before expiry: %v", err)
	}
	if record.message != old {
		t.Fatal("verified bytes are not the stored bytes")
	}
	clock = expires
	if _, err = s.verifyChallengeWith(context.Background(), q, id, proof, loginOperation, "", "", ""); err == nil {
		t.Fatal("expired challenge with the old statement accepted")
	}
}

func TestLegacySignInMessageNamesIncipio(t *testing.T) {
	a := &Auth{domain: "kindle.test", clock: func() time.Time { return time.Date(2026, 12, 12, 0, 0, 0, 0, time.UTC) }}
	message := a.buildMessage("0x1111111111111111111111111111111111111111", strings.Repeat("c", 32))
	if !strings.Contains(message, "\n\nSign in to incipio. This request will not trigger a blockchain transaction or cost any gas.\n\n") {
		t.Fatalf("legacy sign-in message = %q", message)
	}
	requireNoOldBrand(t, "legacy sign-in message", message)
}

func TestRecoveryGuidanceNamesIncipio(t *testing.T) {
	s := &Identity{now: time.Now, observe: func(string) {}}
	router := chi.NewRouter()
	s.registerOwnerV2Routes(router)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest("GET", "/v2/auth/recovery-guidance", nil))
	body, _ := io.ReadAll(response.Body)
	if response.Code != 200 || !strings.Contains(string(body), brandWord+" cannot restore keys or transfer token ownership.") {
		t.Fatalf("recovery guidance %d %s", response.Code, body)
	}
	requireNoOldBrand(t, "recovery guidance", string(body))
}
