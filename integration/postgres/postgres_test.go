package main

import (
	"context"
	"database/sql"
	"os"
	"testing"
	"time"

	_ "github.com/lib/pq"
)

func TestGeneratedFindUsersAgainstPostgres(t *testing.T) {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://postgres@127.0.0.1:5432/postgres?sslmode=disable"
	}

	db, err := sql.Open("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		t.Fatalf("connect to PostgreSQL: %v", err)
	}

	if _, err := db.ExecContext(ctx, `CREATE TEMP TABLE users (
		id bigint PRIMARY KEY,
		name text NOT NULL,
		age bigint NOT NULL
	)`); err != nil {
		t.Fatalf("create temporary users table: %v", err)
	}
	for _, user := range []struct {
		id   int
		name string
		age  int
	}{{1, "Ada", 36}, {2, "Linus", 28}, {3, "Grace", 42}} {
		if _, err := db.ExecContext(ctx, `INSERT INTO users (id, name, age) VALUES ($1, $2, $3)`, user.id, user.name, user.age); err != nil {
			t.Fatalf("insert fixture user: %v", err)
		}
	}

	got, err := FindUsers(ctx, db, 30, 10, 0)
	if err != nil {
		t.Fatalf("execute generated query: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("FindUsers returned %d rows, want 2: %#v", len(got), got)
	}
	if got[0].ID != 1 || got[0].Name != "Ada" || got[1].ID != 3 || got[1].Name != "Grace" {
		t.Fatalf("FindUsers returned unexpected rows: %#v", got)
	}

	filtered, err := FindUsersByFilter(ctx, db, FindUsersByFilterParams{
		MinAge:     30,
		PageSize:   1,
		PageOffset: 1,
	})
	if err != nil {
		t.Fatalf("execute generated query with parameter struct: %v", err)
	}
	if len(filtered) != 1 || filtered[0].ID != 3 || filtered[0].Name != "Grace" {
		t.Fatalf("FindUsersByFilter returned unexpected rows: %#v", filtered)
	}
}
