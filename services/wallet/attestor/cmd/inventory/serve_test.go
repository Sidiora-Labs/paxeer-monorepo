package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/human/wallet/attestor/internal/auth/agent"
	"github.com/Sidiora-Labs/Paxeer-X-Network/human/wallet/attestor/internal/server"
)

type loopbackGateway struct {
	mu                 sync.Mutex
	requests           []server.InventoryKey
	posts              []server.WalletInventory
	confirm            bool
	document           inventoryDocument
	documentReads      int
	requestStatus      int
	beforeConfirmation func()
	server             *httptest.Server
}

func newLoopbackGateway(t *testing.T, requests []server.InventoryKey) *loopbackGateway {
	t.Helper()
	gateway := &loopbackGateway{requests: requests, confirm: true}
	gateway.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-admin" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		gateway.mu.Lock()
		defer gateway.mu.Unlock()
		switch {
		case r.Method == http.MethodGet && r.URL.Path == admitPath:
			gateway.documentReads++
			w.Header().Set("Cache-Control", "no-store")
			_ = json.NewEncoder(w).Encode(gateway.document)
		case r.Method == http.MethodGet && r.URL.Path == requestsPath:
			if gateway.requestStatus != 0 {
				w.WriteHeader(gateway.requestStatus)
				_, _ = io.WriteString(w, "test-admin\n"+gateway.document.Token)
				return
			}
			_ = json.NewEncoder(w).Encode(requestEnvelope{InventoryRequests: gateway.requests})
		case r.Method == http.MethodPost && r.URL.Path == admitPath:
			var body struct {
				Token string `json:"token"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			verifier := gatewayVerifier(t)
			var inventory server.WalletInventory
			if err := verifier.Decode(body.Token, agent.InventoryAudience, maxLifetime, &inventory); err != nil {
				t.Fatalf("gateway received invalid inventory: %v", err)
			}
			gateway.posts = append(gateway.posts, inventory)
			if gateway.beforeConfirmation != nil {
				gateway.beforeConfirmation()
			}
			members := make([]postMember, 0, len(inventory.Members))
			for _, member := range inventory.Members {
				sequence := inventory.Sequence
				if !gateway.confirm {
					sequence = "0"
				}
				members = append(members, postMember{NodeID: member.ID, Sequence: sequence})
			}
			_ = json.NewEncoder(w).Encode(postResponse{Sequence: inventory.Sequence, Members: members, Retained: &gateway.confirm})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(gateway.server.Close)
	return gateway
}

var testGatewayVerifier *agent.SignedVerifier

func gatewayVerifier(t *testing.T) *agent.SignedVerifier {
	t.Helper()
	if testGatewayVerifier == nil {
		t.Fatal("gateway verifier not initialized")
	}
	return testGatewayVerifier
}

func newServeFixture(t *testing.T, requests []server.InventoryKey) (*inventoryService, *loopbackGateway, *inventoryFixture) {
	t.Helper()
	f := newFixture(t)
	f.init(t)
	verifier, err := agent.NewSignedVerifier(f.public, "wallet-inventory-owner", "wallet-tenant")
	if err != nil {
		t.Fatal(err)
	}
	testGatewayVerifier = verifier
	t.Cleanup(func() { testGatewayVerifier = nil })
	gateway := newLoopbackGateway(t, requests)
	gateway.document = inventoryDocument{Sequence: "1", Token: strings.TrimSpace(string(readFile(t, f.inventory)))}
	service := &inventoryService{
		settings: serveSettings{
			gatewayURL:         gateway.server.URL,
			adminToken:         "test-admin",
			stateDir:           f.dir,
			interval:           time.Second,
			renewalMargin:      time.Second,
			maxGenerationsHour: 100,
			maxKeysOwner:       100,
		},
		private:  *f.key,
		verifier: verifier,
		client:   gateway.server.Client(),
	}
	return service, gateway, f
}

func generationRequest(keyID, curve, owner string) server.InventoryKey {
	return server.InventoryKey{KeyID: keyID, Curve: curve, Owner: owner, Operations: []string{"generate"}}
}

func signingRequest(keyID, curve, owner string) server.InventoryKey {
	public, _, _ := ed25519.GenerateKey(rand.Reader)
	return server.InventoryKey{KeyID: keyID, Epoch: 1, Curve: curve, PublicKey: hex.EncodeToString(public), Owner: owner, Operations: []string{"sign", "refresh"}}
}

func decodeState(t *testing.T, f *inventoryFixture) server.WalletInventory {
	t.Helper()
	return f.decode(t)
}

func TestServeApprovesAndPostsGeneration(t *testing.T) {
	request := generationRequest("account:user-a:standard:ed25519:0", "ed25519", "user-a")
	service, gateway, f := newServeFixture(t, []server.InventoryKey{request})
	if err := service.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(gateway.posts) != 1 || len(gateway.posts[0].Keys) != 1 || !reflect.DeepEqual(gateway.posts[0].Keys[0], request) {
		t.Fatalf("generation was not posted: %+v", gateway.posts)
	}
	if got := decodeState(t, f); got.Sequence != "2" || got.Keys[0].KeyID != request.KeyID {
		t.Fatalf("state did not retain generation: %+v", got)
	}
	journal, err := os.ReadFile(filepath.Join(f.dir, stateJournalName))
	if err != nil || !strings.Contains(string(journal), `"key_id":"account:user-a:standard:ed25519:0"`) {
		t.Fatalf("approval journal missing key: %v %s", err, journal)
	}
}

func TestServeFollowsGenerationWithSigningRequest(t *testing.T) {
	keyID := "account:user-b:standard:ed25519:0"
	service, gateway, f := newServeFixture(t, []server.InventoryKey{generationRequest(keyID, "ed25519", "user-b")})
	if err := service.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	gateway.requests = []server.InventoryKey{signingRequest(keyID, "ed25519", "user-b")}
	if err := service.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	got := decodeState(t, f)
	if got.Sequence != "3" || len(got.Keys) != 1 || !hasOperation(got.Keys[0], "sign") || got.Keys[0].PublicKey == "" {
		t.Fatalf("signing admission did not follow generation: %+v", got)
	}
}

func TestServeLeavesSigningWithoutGenerationUnapproved(t *testing.T) {
	keyID := "account:user-c:standard:ed25519:0"
	service, gateway, f := newServeFixture(t, []server.InventoryKey{signingRequest(keyID, "ed25519", "user-c")})
	before := readFile(t, f.inventory)
	requests := append([]server.InventoryKey(nil), gateway.requests...)
	if err := service.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(gateway.posts) != 0 || decodeState(t, f).Sequence != "1" {
		t.Fatalf("unapproved signing request changed state: %+v", gateway.posts)
	}
	if string(readFile(t, f.inventory)) != string(before) || !reflect.DeepEqual(gateway.requests, requests) {
		t.Fatal("unapproved signing request changed the inventory or request list")
	}
	journal, err := os.ReadFile(filepath.Join(f.dir, stateJournalName))
	if err != nil || !strings.Contains(string(journal), `"unapproved":1`) {
		t.Fatalf("unapproved count missing: %v %s", err, journal)
	}
}

func TestServeAppliesHourlyGenerationLimit(t *testing.T) {
	first := generationRequest("wallet:user-d:standard:secp256k1:0", "secp256k1", "user-d")
	second := generationRequest("wallet:user-d:funded:secp256k1:0", "secp256k1", "user-d")
	service, gateway, f := newServeFixture(t, []server.InventoryKey{first, second})
	service.settings.maxGenerationsHour = 1
	if err := service.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	got := decodeState(t, f)
	if len(got.Keys) != 1 || got.Keys[0].KeyID != first.KeyID || len(gateway.posts) != 1 {
		t.Fatalf("hourly limit not applied: %+v", got)
	}
	journal, err := os.ReadFile(filepath.Join(f.dir, stateJournalName))
	if err != nil || !strings.Contains(string(journal), `"unapproved":1`) {
		t.Fatalf("limited request count missing: %v %s", err, journal)
	}
	gateway.requests = []server.InventoryKey{second}
	restarted := &inventoryService{settings: service.settings, private: service.private, verifier: service.verifier, client: service.client}
	if err := restarted.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := decodeState(t, f); got.Sequence != "2" || len(got.Keys) != 1 || got.Keys[0].KeyID != first.KeyID || len(gateway.posts) != 1 {
		t.Fatalf("hourly limit did not hold across rounds and restart: %+v", got)
	}
}

func TestServeRenewsInsideMargin(t *testing.T) {
	service, gateway, f := newServeFixture(t, nil)
	service.settings.renewalMargin = 10 * 24 * time.Hour
	current := decodeState(t, f)
	current.ExpiresAt = time.Now().Add(2 * time.Hour).Unix()
	token, err := encodeInventory(f.key, current)
	if err != nil {
		t.Fatal(err)
	}
	if err := writeInventory(f.inventory, []byte(token+"\n")); err != nil {
		t.Fatal(err)
	}
	if err := service.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	got := decodeState(t, f)
	if len(gateway.posts) != 1 || got.Sequence != "2" || got.ExpiresAt <= current.ExpiresAt {
		t.Fatalf("inventory was not renewed: before=%+v after=%+v", current, got)
	}
	if !reflect.DeepEqual(got.Members, current.Members) || !reflect.DeepEqual(got.Keys, current.Keys) {
		t.Fatalf("renewal changed members or keys: %+v", got)
	}
}

func TestServeUnconfirmedPostLeavesSequenceForRetry(t *testing.T) {
	request := generationRequest("account:user-e:standard:ed25519:0", "ed25519", "user-e")
	service, gateway, f := newServeFixture(t, []server.InventoryKey{request})
	before, err := os.ReadFile(f.inventory)
	if err != nil {
		t.Fatal(err)
	}
	gateway.confirm = false
	if err := service.round(context.Background()); err == nil {
		t.Fatal("unconfirmed post unexpectedly succeeded")
	}
	after, err := os.ReadFile(f.inventory)
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) || decodeState(t, f).Sequence != "1" {
		t.Fatal("unconfirmed post changed inventory state")
	}
	if _, err := os.Stat(filepath.Join(f.dir, stateJournalName)); !os.IsNotExist(err) {
		t.Fatalf("unconfirmed post wrote an approval journal: %v", err)
	}
	gateway.confirm = true
	if err := service.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	if decodeState(t, f).Sequence != "2" {
		t.Fatal("retry did not carry the same candidate sequence")
	}
	if len(gateway.posts) != 2 || gateway.posts[0].Sequence != "2" || gateway.posts[1].Sequence != gateway.posts[0].Sequence {
		t.Fatalf("post retry sequences differ: %+v", gateway.posts)
	}
}

func TestServeHealthRequiresRecentRound(t *testing.T) {
	service, _, _ := newServeFixture(t, nil)
	service.settings.interval = 20 * time.Millisecond
	request := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	response := httptest.NewRecorder()
	service.healthHandler().ServeHTTP(response, request)
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("initial health status = %d", response.Code)
	}
	service.markRound(time.Now())
	response = httptest.NewRecorder()
	service.healthHandler().ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("healthy status = %d", response.Code)
	}
	service.markRound(time.Now().Add(-time.Minute))
	response = httptest.NewRecorder()
	service.healthHandler().ServeHTTP(response, request)
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("stale health status = %d", response.Code)
	}
}

func TestServeTakesFirstInventoryFromGateway(t *testing.T) {
	request := generationRequest("account:user-first:standard:ed25519:0", "ed25519", "user-first")
	service, gateway, _ := newServeFixture(t, []server.InventoryKey{request})
	service.settings.stateDir = t.TempDir()
	path := filepath.Join(service.settings.stateDir, stateInventoryName)
	if err := service.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	if gateway.documentReads != 1 {
		t.Fatalf("first inventory reads = %d", gateway.documentReads)
	}
	current, err := readInventory(path, service.verifier)
	if err != nil {
		t.Fatal(err)
	}
	if current.Sequence != "2" || len(current.Keys) != 1 || !reflect.DeepEqual(current.Keys[0], request) {
		t.Fatalf("first round did not retain approval: %+v", current)
	}
	if len(gateway.posts) != 1 || !reflect.DeepEqual(gateway.posts[0].Keys, current.Keys) {
		t.Fatalf("first round did not post approval: %+v", gateway.posts)
	}
	restarted := &inventoryService{settings: service.settings, private: service.private, verifier: service.verifier, client: service.client}
	if err := restarted.round(context.Background()); err != nil {
		t.Fatal(err)
	}
	if gateway.documentReads != 1 || len(gateway.posts) != 1 {
		t.Fatal("restart did not use the retained inventory")
	}
	if current, err := readInventory(path, service.verifier); err != nil || current.Sequence != "2" {
		t.Fatalf("restart did not preserve the verified inventory: %v", err)
	}
	t.Run("retains the initial signed text without a renewal", func(t *testing.T) {
		service, gateway, _ := newServeFixture(t, nil)
		service.settings.stateDir = t.TempDir()
		if err := service.round(context.Background()); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(service.settings.stateDir, stateInventoryName)
		if got := strings.TrimSpace(string(readFile(t, path))); got != gateway.document.Token {
			t.Fatal("initial signed text differs from the gateway document")
		}
		if _, err := readInventory(path, service.verifier); err != nil {
			t.Fatal(err)
		}
		if gateway.documentReads != 1 || len(gateway.posts) != 0 {
			t.Fatal("initial document was not retained in one read")
		}
	})
}

func TestServeDropsFirstInventoryThatDoesNotVerify(t *testing.T) {
	request := generationRequest("account:user-first:standard:ed25519:0", "ed25519", "user-first")
	service, gateway, f := newServeFixture(t, []server.InventoryKey{request})
	otherKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	gateway.document.Token, err = encodeInventory(otherKey, decodeState(t, f))
	if err != nil {
		t.Fatal(err)
	}
	service.settings.stateDir = t.TempDir()
	if err := service.round(context.Background()); err == nil {
		t.Fatal("first inventory signed by another key was accepted")
	}
	if _, err := os.Stat(filepath.Join(service.settings.stateDir, stateInventoryName)); !os.IsNotExist(err) {
		t.Fatalf("invalid first inventory was written: %v", err)
	}
	if gateway.documentReads != 1 || len(gateway.posts) != 0 || !service.lastRound.IsZero() {
		t.Fatal("invalid first inventory completed a round or posted an approval")
	}
}

func TestServeKeepsStateInventoryWithoutGatewayRead(t *testing.T) {
	for _, invalid := range []bool{false, true} {
		t.Run(strconv.FormatBool(invalid), func(t *testing.T) {
			service, gateway, f := newServeFixture(t, nil)
			if invalid {
				writeFile(t, f.inventory, []byte("invalid inventory"))
			}
			before := readFile(t, f.inventory)
			err := service.round(context.Background())
			if (err != nil) != invalid {
				t.Fatalf("state inventory round error = %v", err)
			}
			if gateway.documentReads != 0 || string(readFile(t, f.inventory)) != string(before) {
				t.Fatal("state inventory was replaced or fetched from the gateway")
			}
		})
	}
}

func TestServeWritesLineForFailedRound(t *testing.T) {
	cases := []struct {
		step    string
		prepare func(*testing.T, *inventoryService, *loopbackGateway, *inventoryFixture)
	}{
		{"read of the state", func(t *testing.T, _ *inventoryService, _ *loopbackGateway, f *inventoryFixture) {
			writeFile(t, f.inventory, []byte("invalid inventory"))
		}},
		{"first document", func(t *testing.T, s *inventoryService, g *loopbackGateway, _ *inventoryFixture) {
			s.settings.stateDir = t.TempDir()
			g.document.Token = "invalid inventory"
		}},
		{"read of the requests", func(_ *testing.T, _ *inventoryService, g *loopbackGateway, _ *inventoryFixture) {
			g.requestStatus = http.StatusServiceUnavailable
		}},
		{"approval", func(t *testing.T, s *inventoryService, _ *loopbackGateway, _ *inventoryFixture) {
			writeFile(t, filepath.Join(s.settings.stateDir, stateJournalName), []byte("invalid journal"))
		}},
		{"post", func(_ *testing.T, _ *inventoryService, g *loopbackGateway, _ *inventoryFixture) {
			g.confirm = false
		}},
		{"write", func(t *testing.T, _ *inventoryService, g *loopbackGateway, f *inventoryFixture) {
			g.beforeConfirmation = func() {
				if err := os.Remove(f.inventory); err != nil {
					t.Error(err)
					return
				}
				if err := os.Mkdir(f.inventory, 0o700); err != nil {
					t.Error(err)
				}
			}
		}},
	}
	for _, tc := range cases {
		t.Run(tc.step, func(t *testing.T) {
			requests := []server.InventoryKey{generationRequest("account:user-log:standard:ed25519:0", "ed25519", "user-log")}
			service, gateway, f := newServeFixture(t, requests)
			tc.prepare(t, service, gateway, f)
			output, err := os.CreateTemp(t.TempDir(), "stderr")
			if err != nil {
				t.Fatal(err)
			}
			defer output.Close()
			stderr := os.Stderr
			os.Stderr = output
			err = service.round(context.Background())
			os.Stderr = stderr
			if err == nil {
				t.Fatal("round unexpectedly succeeded")
			}
			line := string(readFile(t, output.Name()))
			if strings.Count(line, "\n") != 1 || !strings.Contains(line, "step="+strconv.Quote(tc.step)) || !strings.Contains(line, "error=") {
				t.Fatalf("failed round output lacks one step and error line: %q", line)
			}
			if _, err := time.Parse(time.RFC3339Nano, strings.Fields(line)[0]); err != nil {
				t.Fatalf("failed round output lacks a timestamp: %v", err)
			}
			secrets := append(strings.Split(gateway.document.Token, "."), service.settings.adminToken, "test-", "admin", f.key.D.Text(16))
			for _, secret := range secrets {
				if secret != "" && strings.Contains(line, secret) {
					t.Fatal("failed round output contains credential or signed document text")
				}
			}
			if !service.lastRound.IsZero() {
				t.Fatal("failed round advanced health state")
			}
		})
	}
}
