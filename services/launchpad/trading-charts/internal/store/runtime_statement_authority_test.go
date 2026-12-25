package store

import (
	"context"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5/pgxpool"
)

func assertRuntimeStatementAuthority(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	root := coordinatortest.RepositoryRoot(t)
	charts := "services/launchpad/trading-charts/internal/"
	shared := "sdk/launchpad/shared/delivery/"
	// The legacy candle store and development sources run only in development.
	// Production uses ExactStore, the accounting consumer and ordered delivery.
	paths := []string{
		charts + "store/transactional.go", charts + "store/series.go", charts + "store/relay_batch.go",
		charts + "store/rebuild.go", charts + "store/rebuild_stream.go", charts + "store/retention.go",
		charts + "engine/exact_transaction.go", charts + "engine/series.go",
		charts + "engine/rollup.go", charts + "engine/candle_stream.go", charts + "engine/archive_parity.go",
		charts + "consumer/swap_consumer.go", charts + "consumer/source_bootstrap.go", charts + "consumer/source_warmup.go",
		charts + "consumer/source_authority.go", charts + "consumer/completeness.go", charts + "app/app.go",
		charts + "httpapi/symbols.go", charts + "httpapi/metadata_store.go",
		charts + "httpapi/history_cache.go", charts + "httpapi/history_supply.go",
		"sdk/launchpad/shared/accounting/sourcebootstrap/sourcebootstrap.go",
		"sdk/launchpad/shared/canonicalsource/freshness.go", "sdk/launchpad/shared/queue/queue.go",
		shared + "durable_ordered.go",
		shared + "store.go", shared + "partition.go", shared + "stream.go",
	}
	var statements []runtimeStatement
	for _, path := range paths {
		set := token.NewFileSet()
		file, err := parser.ParseFile(set, filepath.Join(root, path), nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			if path == shared+"store.go" && fn.Name.Name != "ConsumeOrdered" && fn.Name.Name != "QuarantineAfterRollback" {
				continue
			}
			if path == shared+"partition.go" && (fn.Name.Name == "AppendTx" || fn.Name.Name == "PartitionSchemaDDL") {
				continue
			}
			if path == shared+"stream.go" && fn.Name.Name != "AppendTx" {
				continue
			}
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				call, ok := node.(*ast.CallExpr)
				if !ok || len(call.Args) < 2 {
					return true
				}
				method, ok := call.Fun.(*ast.SelectorExpr)
				if !ok || (method.Sel.Name != "Exec" && method.Sel.Name != "Query" && method.Sel.Name != "QueryRow" && method.Sel.Name != "queryRow") {
					return true
				}
				statements = append(statements, runtimeStatement{path: path, set: set, fn: fn, call: call, method: method.Sel.Name})
				return true
			})
		}
	}
	for _, input := range statements {
		concrete := runtimeStatementInputs(t, input, statements, map[*ast.FuncDecl]bool{})
		if len(concrete) == 0 {
			t.Fatalf("runtime SQL has no concrete callers: %s/%s", input.path, input.fn.Name.Name)
		}
		for _, source := range concrete {
			predicates := []string{"consumer_id=$1 AND projection_generation=$2 AND partition_kind=$3 AND partition_key=$4"}
			if source.fn.Name.Name == "QuarantineAfterRollback" {
				predicates = append(predicates, "consumer_id=$1 AND projection_generation=$2")
			}
			for i, predicate := range predicates {
				schema := "candles"
				if source.path == charts+"consumer/source_authority.go" || source.path == charts+"httpapi/symbols.go" {
					schema = "indexer"
				}
				statement := runtimeStatementSQL(t, source.call.Args[1], schema, predicate)
				name := fmt.Sprintf("%s/%s/%d/%d", filepath.Base(source.path), source.fn.Name.Name, source.set.Position(source.call.Pos()).Line, i)
				t.Run(name, func(t *testing.T) {
					ctx := context.Background()
					tx, err := pool.Begin(ctx)
					if err != nil {
						t.Fatal(err)
					}
					defer func() {
						if err := tx.Rollback(ctx); err != nil {
							t.Error(err)
						}
					}()
					t.Logf("%s: %s", source.path, statement)
					// PostgreSQL cannot EXPLAIN transaction settings or table locks.
					if strings.HasPrefix(statement, "LOCK TABLE ") || strings.HasPrefix(statement, "SET LOCAL ") {
						if _, err := tx.Exec(ctx, statement); err != nil {
							t.Fatal(err)
						}
						return
					}
					conn := tx.Conn()
					plan, err := conn.Prepare(ctx, "", "EXPLAIN "+statement)
					if err != nil {
						t.Fatal(err)
					}
					rows, err := tx.Query(ctx, "EXPLAIN "+statement, make([]any, len(plan.ParamOIDs))...)
					if err != nil {
						t.Fatal(err)
					}
					rows.Close()
					if err := rows.Err(); err != nil {
						t.Fatal(err)
					}
				})
			}
		}
	}
}

type runtimeStatement struct {
	path   string
	set    *token.FileSet
	fn     *ast.FuncDecl
	call   *ast.CallExpr
	method string
}

func runtimeStatementInputs(t *testing.T, input runtimeStatement, statements []runtimeStatement, visiting map[*ast.FuncDecl]bool) []runtimeStatement {
	t.Helper()
	identifier, ok := input.call.Args[1].(*ast.Ident)
	if !ok || identifier.Obj == nil {
		return []runtimeStatement{input}
	}
	field, ok := identifier.Obj.Decl.(*ast.Field)
	if !ok {
		return []runtimeStatement{input}
	}
	parameter := -1
	index := 0
	for _, candidate := range input.fn.Type.Params.List {
		for _, name := range candidate.Names {
			if candidate == field && name.Name == identifier.Name {
				parameter = index
			}
			index++
		}
	}
	kind, ok := field.Type.(*ast.Ident)
	if parameter != 1 || !ok || kind.Name != "string" {
		t.Fatalf("unsupported runtime SQL parameter: %s/%s", input.path, input.fn.Name.Name)
	}
	if visiting[input.fn] {
		return nil
	}
	visiting[input.fn] = true
	defer delete(visiting, input.fn)
	var concrete []runtimeStatement
	for _, caller := range statements {
		if caller.method == input.fn.Name.Name {
			concrete = append(concrete, runtimeStatementInputs(t, caller, statements, visiting)...)
		}
	}
	return concrete
}

func TestRuntimeRoleSymbolSourceColumns(t *testing.T) {
	root := coordinatortest.RepositoryRoot(t)
	file, err := parser.ParseFile(token.NewFileSet(), filepath.Join(root, "services/launchpad/trading-charts/internal/httpapi/symbols.go"), nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	queryPattern := regexp.MustCompile(`(?i)^SELECT\s+([a-z_][a-z0-9_]*(?:\s*,\s*[a-z_][a-z0-9_]*)*)\s+FROM\s+indexer\.indexer_canonical_creations_v1\s+WHERE\s+([a-z_][a-z0-9_]*)\s*=\s*\$1$`)
	var columns []string
	statements := 0
	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Name.Name != "resolve" || fn.Recv == nil || fn.Body == nil || len(fn.Recv.List) != 1 {
			continue
		}
		receiver := fn.Recv.List[0].Type
		if pointer, ok := receiver.(*ast.StarExpr); ok {
			receiver = pointer.X
		}
		name, ok := receiver.(*ast.Ident)
		if !ok || name.Name != "CanonicalPoolMetadataSource" {
			continue
		}
		ast.Inspect(fn.Body, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			method, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || method.Sel.Name != "QueryRow" || len(call.Args) < 2 {
				return true
			}
			statement := runtimeStatementSQL(t, call.Args[1], "indexer", "")
			parts := queryPattern.FindStringSubmatch(statement)
			if parts == nil {
				t.Fatalf("unsupported canonical symbol statement: %s", statement)
			}
			for _, column := range strings.Split(parts[1], ",") {
				columns = append(columns, strings.TrimSpace(column))
			}
			columns = append(columns, parts[2])
			statements++
			return true
		})
	}
	if statements != 1 || len(columns) == 0 {
		t.Fatalf("canonical symbol statements: got %d with columns %v", statements, columns)
	}
	raw, err := os.ReadFile(filepath.Join(root, "migrations/grants.json"))
	if err != nil {
		t.Fatal(err)
	}
	var document struct {
		Roles []production.RoleManifest `json:"roles"`
	}
	if err := json.Unmarshal(raw, &document); err != nil {
		t.Fatal(err)
	}
	var grants []production.Grant
	for _, role := range document.Roles {
		if role.RuntimeRole != "candles_runtime" {
			continue
		}
		for _, grant := range role.Grants {
			if grant.Schema == "indexer" && grant.Object == "indexer_canonical_creations_v1" {
				grants = append(grants, grant)
			}
		}
	}
	if len(grants) != 1 {
		t.Fatalf("canonical creations grants for candles_runtime: got %d", len(grants))
	}
	grant := grants[0]
	if !grant.View || grant.ObjectKind != "view" || grant.GrantOption || len(grant.Privileges) != 1 || grant.Privileges[0] != "SELECT" || len(grant.Columns) == 0 {
		t.Fatalf("canonical creations requires a column-scoped SELECT grant: %+v", grant)
	}
	for _, column := range columns {
		found := false
		for _, allowed := range grant.Columns {
			found = found || column == allowed
		}
		if !found {
			t.Errorf("candles_runtime canonical creations grant omits symbol source column %q", column)
		}
	}
}

func runtimeStatementSQL(t *testing.T, expr ast.Expr, schema, predicate string) string {
	t.Helper()
	switch v := expr.(type) {
	case *ast.BasicLit:
		if v.Kind == token.STRING {
			s, err := strconv.Unquote(v.Value)
			if err != nil {
				t.Fatal(err)
			}
			return s
		}
	case *ast.BinaryExpr:
		if v.Op == token.ADD {
			return runtimeStatementSQL(t, v.X, schema, predicate) + runtimeStatementSQL(t, v.Y, schema, predicate)
		}
	case *ast.Ident:
		if v.Obj != nil && v.Obj.Kind == ast.Con {
			if declaration, ok := v.Obj.Decl.(*ast.ValueSpec); ok {
				for i, name := range declaration.Names {
					if name.Name == v.Name && i < len(declaration.Values) {
						return runtimeStatementSQL(t, declaration.Values[i], schema, predicate)
					}
				}
			}
		}
		switch v.Name {
		case "q", "schema":
			return schema
		case "predicate", "consumerPredicate":
			return predicate
		}
	case *ast.SelectorExpr:
		if receiver, ok := v.X.(*ast.Ident); ok && receiver.Name == "g" && v.Sel.Name == "schema" {
			return "recovery"
		}
		if v.Sel.Name == "Schema" {
			return "candles"
		}
	case *ast.CallExpr:
		if method, ok := v.Fun.(*ast.SelectorExpr); ok {
			if method.Sel.Name == "table" && len(v.Args) == 1 {
				return "candles." + runtimeStatementSQL(t, v.Args[0], schema, predicate)
			}
			if method.Sel.Name == "Sanitize" {
				id, ok := method.X.(*ast.CompositeLit)
				if ok && len(id.Elts) == 1 {
					if name, ok := id.Elts[0].(*ast.Ident); ok && name.Name == "partitionSchema" {
						return "indexer"
					}
				}
				if ok && len(id.Elts) == 2 {
					first, schemaOK := id.Elts[0].(*ast.SelectorExpr)
					if schemaOK && first.Sel.Name == "Schema" {
						if table, ok := id.Elts[1].(*ast.BasicLit); ok && table.Kind == token.STRING {
							return "candles." + runtimeStatementSQL(t, table, schema, predicate)
						}
					}
					second, functionOK := id.Elts[1].(*ast.Ident)
					if schemaOK && functionOK && first.Sel.Name == "Schema" && second.Name == "function" {
						return "api_stream.append_candle"
					}
				}
			}
		}
	}
	t.Fatalf("unresolved runtime SQL expression: %T at %d", expr, expr.Pos())
	return ""
}
