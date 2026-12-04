//go:build integration

package store

import (
	"context"
	"database/sql"
	"os"
	"testing"

	_ "github.com/go-sql-driver/mysql"
)

// Runs the Store contract against a real MySQL. CI starts one; locally:
//
//	MYSQL_TEST_DSN='root:pass@tcp(127.0.0.1:3306)/blunder_test?parseTime=true' go test -tags integration ./...
func TestMySQLStore(t *testing.T) {
	dsn := os.Getenv("MYSQL_TEST_DSN")
	if dsn == "" {
		t.Skip("MYSQL_TEST_DSN not set")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	ctx := context.Background()
	for _, table := range []string{"archive_games", "archive_months", "games", "reports", "players"} {
		if _, err := db.ExecContext(ctx, "DROP TABLE IF EXISTS "+table); err != nil {
			t.Fatal(err)
		}
	}
	s := &MySQL{DB: db}
	if err := s.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	// Migrations must be safe to run on every start.
	if err := s.Migrate(ctx); err != nil {
		t.Fatalf("second migrate: %v", err)
	}
	runSuite(t, s)
}
