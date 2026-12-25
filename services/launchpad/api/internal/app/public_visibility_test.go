package app

import (
	"context"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
)

func TestSocketsRoleRefusesInvalidExclusions(t *testing.T) {
	var st *store.Store
	if _, err := st.PublicVisibility(context.Background(), `{"coins":["not-an-address"]}`); err == nil {
		t.Fatal("invalid exclusions accepted")
	}
}
