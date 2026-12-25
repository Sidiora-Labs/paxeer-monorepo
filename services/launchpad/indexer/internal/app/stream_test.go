package app

import (
	"log/slog"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/processor"
)

type qualifiedStreamFixture struct{ processor.QualifiedBatchSource }

func TestEmptyStreamDoesNotInstallObserver(t *testing.T) {
	deps := processor.Deps{QualifiedBatchSource: qualifiedStreamFixture{}}
	t.Setenv("KERNEL_STREAM_URL", "")
	if configureStream("", &deps, slog.Default()) != nil || deps.AfterCommit != nil {
		t.Fatal("stream constructed while disabled")
	}
	t.Setenv("KERNEL_STREAM_URL", "http://127.0.0.1")
	if configureStream("", &deps, slog.Default()) == nil || deps.AfterCommit == nil {
		t.Fatal("missing observer")
	}
}
