package serve

import (
	"context"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/storage"
	"github.com/go-chi/chi/v5"
)

type accountBucket struct {
	allowed, reads int
	key            string
	denied         bool
}

func (b *accountBucket) Allowed(_ context.Context, key string) error {
	b.allowed++
	if b.denied || key != b.key {
		return errors.New("denied")
	}
	return nil
}
func (b *accountBucket) Get(_ context.Context, key string) (*storage.Object, error) {
	b.reads++
	if key != b.key {
		return nil, storage.ErrNotFound
	}
	return &storage.Object{ContentType: "image/png", Size: 5, Body: io.NopCloser(strings.NewReader("image")), ETag: "digest"}, nil
}
func (b *accountBucket) Head(_ context.Context, key string) (*storage.ObjectInfo, error) {
	b.reads++
	if key != b.key {
		return nil, storage.ErrNotFound
	}
	return &storage.ObjectInfo{ContentType: "image/png", Size: 5, ETag: "digest"}, nil
}

func TestConnectedAccountDelivery(t *testing.T) {
	b := &accountBucket{}
	h := NewApproved(Deps{Buckets: map[string]Reader{"public": b}}, b)
	h.connected = true
	r := chi.NewRouter()
	if err := h.RegisterConnectedRoutes(r, "public"); err != nil {
		t.Fatal(err)
	}
	request := func(method, path, byteRange string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		if byteRange != "" {
			req.Header.Set("Range", byteRange)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}
	wallet := "0x" + strings.Repeat("a", 40)
	id := "6f1c2a0e-8a4b-4f43-9a51-5f3c1d7e9b20"
	file := strings.Repeat("b", 64) + ".png"
	account := "account/" + wallet + "/" + id
	for _, prefix := range []string{strings.Repeat("c", 64), account} {
		for _, size := range []string{"256", "512", "1024"} {
			b.key = "approved/" + prefix + "/" + size + "/" + file
			for _, tc := range []struct {
				method, byteRange, body string
				status                  int
			}{
				{"GET", "", "image", 200},
				{"HEAD", "", "", 200},
				{"GET", "bytes=1-2", "ma", 206},
				{"GET", "bytes=0-1,3-4", "invalid range\n", 416},
			} {
				w := request(tc.method, "/"+b.key, tc.byteRange)
				if w.Code != tc.status || w.Body.String() != tc.body ||
					w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("CDN-Cache-Control") != "no-store" ||
					w.Header().Get("X-Content-Type-Options") != "nosniff" || tc.status < 400 && w.Header().Get("Content-Type") != "image/png" {
					t.Fatalf("%s %v: %d %v %q", b.key, tc, w.Code, w.Header(), w.Body.String())
				}
			}
		}
	}
	b.denied = true
	reads := b.reads
	path := "/" + b.key
	if w := request("GET", path, ""); w.Code != 404 || w.Body.String() != "media unavailable\n" || b.reads != reads {
		t.Fatal(w)
	}
	calls := b.allowed
	for _, pair := range [][2]string{
		{"approved", "quarantine"},
		{"approved", "private"},
		{"approved", "temporary"},
		{"account", "Account"},
		{"account", "other"},
		{wallet, strings.ToUpper(wallet)},
		{wallet, wallet[1:]},
		{wallet, wallet + "0"},
		{wallet, "0x" + strings.Repeat("g", 40)},
		{id, strings.ToUpper(id)},
		{id, strings.ReplaceAll(id, "-", "")},
		{id, ".."},
		{id, "%2e%2e"},
		{id, id + "%2fprivate"},
		{id, id + "%252f"},
		{id, "%36" + id[1:]},
		{"1024", "128"},
		{"1024", "0512"},
		{file, strings.ToUpper(file)},
		{file, "B" + file[1:]},
		{file, file[1:]},
		{file, file + ".jpg"},
		{file, file + "/more"},
		{file, "..%5c" + file},
	} {
		for _, method := range []string{"GET", "HEAD"} {
			bad := strings.Replace(path, pair[0], pair[1], 1)
			if w := request(method, bad, ""); w.Code != 404 || b.allowed != calls || b.reads != reads {
				t.Errorf("unexpected access %s %s %d", method, bad, w.Code)
			}
		}
	}
}
