package production

import (
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db"
)

func TestBatchPoolOptionsSelectsTheRoleBatchAllocation(t *testing.T) {
	b := allocationFixture()
	if _, err := b.BatchPoolOptions("sociald", "social_1"); err == nil || !strings.Contains(err.Error(), "unregistered batch runtime pool") {
		t.Fatalf("missing batch allocation: %v", err)
	}
	b.Clients = append(b.Clients, ClientBudget{Role: "sociald", PoolID: "sociald_batch", Target: "primary", Transport: db.TransportTransactionPooler, Pooler: "pooler", Alias: "kindle", User: "sociald", QueryClass: db.Batch, Processes: LiveProcesses{Replicas: 1, Maximum: 1}, MaxConnections: 2})
	options, err := b.BatchPoolOptions("sociald", "social_1")
	if err != nil {
		t.Fatal(err)
	}
	if options.QueryClass != db.Batch || options.PoolID != "sociald_batch" || options.MaxConns != 2 || options.Service != "sociald" || options.Instance != "social_1" || options.DatabaseUser != "sociald" {
		t.Fatalf("batch options: %+v", options)
	}
	if statement, lock := options.Deadlines(); statement.Seconds() != 30 || lock.Seconds() != 1 {
		t.Fatalf("batch deadlines: %s %s", statement, lock)
	}
	interactive, err := b.BudgetPoolOptions("sociald", "interactive", "social_1")
	if err != nil || interactive.QueryClass != db.Interactive {
		t.Fatalf("interactive allocation changed: %+v %v", interactive, err)
	}
	if _, err := b.BatchPoolOptions("userd", "user_1"); err == nil {
		t.Fatal("a role without a batch allocation received another role's pool")
	}
	b.Clients = append(b.Clients, ClientBudget{Role: "sociald", PoolID: "sociald_batch_two", Target: "primary", Transport: db.TransportTransactionPooler, Pooler: "pooler", Alias: "kindle", User: "sociald", QueryClass: db.Batch, Processes: LiveProcesses{Replicas: 1, Maximum: 1}, MaxConnections: 1})
	if _, err := b.BatchPoolOptions("sociald", "social_1"); err == nil || !strings.Contains(err.Error(), "ambiguous batch runtime pool") {
		t.Fatalf("ambiguous batch allocation: %v", err)
	}
}
