package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/dc905/blunder-report/server/internal/chesscom"
)

// runSuite checks the Store contract. Memory runs it in every `go test`;
// MySQL runs it in CI against a real database (mysql_integration_test.go).
func runSuite(t *testing.T, s Store) {
	ctx := context.Background()
	at := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)

	t.Run("archives", func(t *testing.T) {
		got, err := s.GetArchives(ctx, "nobody")
		if err != nil || got != nil {
			t.Fatalf("GetArchives(unknown) = %v, %v; want nil, nil", got, err)
		}
		in := Archives{FetchedAt: at, Months: []chesscom.Month{{Year: 2026, Month: 10, URL: "u10"}, {Year: 2026, Month: 11, URL: "u11"}}}
		if err := s.PutArchives(ctx, "diego", in); err != nil {
			t.Fatal(err)
		}
		got, err = s.GetArchives(ctx, "diego")
		if err != nil || got == nil || len(got.Months) != 2 || got.Months[1].URL != "u11" || !got.FetchedAt.Equal(at) {
			t.Fatalf("GetArchives = %+v, %v", got, err)
		}
	})

	t.Run("months", func(t *testing.T) {
		got, err := s.GetMonth(ctx, "diego", 2026, 9)
		if err != nil || got != nil {
			t.Fatalf("GetMonth(uncached) = %v, %v; want nil, nil", got, err)
		}
		g1 := chesscom.Game{URL: "https://www.chess.com/game/live/1", EndTime: 100, TimeClass: "blitz", TimeControl: "180", Rated: true, Rules: "chess",
			ECO: "https://www.chess.com/openings/Italian-Game", PGN: "1. e4 e5 *",
			White: chesscom.Player{Username: "Diego", Rating: 1200, Result: "win"}, Black: chesscom.Player{Username: "opp", Rating: 1190, Result: "resigned"}}
		g2 := g1
		g2.URL, g2.EndTime, g2.PGN = "https://www.chess.com/game/live/2", 200, ""
		if err := s.PutMonth(ctx, Month{Username: "diego", Year: 2026, Month: 11, ETag: `"e1"`, FetchedAt: at, Games: []chesscom.Game{g2, g1}}); err != nil {
			t.Fatal(err)
		}
		got, err = s.GetMonth(ctx, "diego", 2026, 11)
		if err != nil || got == nil {
			t.Fatalf("GetMonth = %v, %v", got, err)
		}
		if got.ETag != `"e1"` || len(got.Games) != 2 {
			t.Fatalf("GetMonth = %+v", got)
		}
		byURL := map[string]chesscom.Game{}
		for _, g := range got.Games {
			byURL[g.URL] = g
		}
		if byURL[g1.URL] != g1 || byURL[g2.URL] != g2 {
			t.Fatalf("games did not round-trip:\n got %+v\nwant %+v and %+v", got.Games, g1, g2)
		}

		// Replacing a month drops games that are no longer in it.
		if err := s.PutMonth(ctx, Month{Username: "diego", Year: 2026, Month: 11, ETag: `"e2"`, FetchedAt: at, Games: []chesscom.Game{g1}}); err != nil {
			t.Fatal(err)
		}
		got, _ = s.GetMonth(ctx, "diego", 2026, 11)
		if len(got.Games) != 1 || got.ETag != `"e2"` {
			t.Fatalf("after replace: %+v", got)
		}

		later := at.Add(time.Hour)
		if err := s.TouchMonth(ctx, "diego", 2026, 11, later); err != nil {
			t.Fatal(err)
		}
		got, _ = s.GetMonth(ctx, "diego", 2026, 11)
		if !got.FetchedAt.Equal(later) {
			t.Fatalf("FetchedAt = %v, want %v", got.FetchedAt, later)
		}
		if err := s.TouchMonth(ctx, "diego", 2020, 1, later); !errors.Is(err, ErrNotFound) {
			t.Fatalf("TouchMonth(uncached) = %v, want ErrNotFound", err)
		}
	})

	t.Run("reports", func(t *testing.T) {
		if _, err := s.GetReport(ctx, "missing123"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("GetReport(missing) = %v, want ErrNotFound", err)
		}
		r := Report{ID: "abcDEF1234", Username: "diego", Data: []byte(`{"a":1}`), CreatedAt: at}
		if err := s.CreateReport(ctx, r); err != nil {
			t.Fatal(err)
		}
		if err := s.CreateReport(ctx, r); err == nil {
			t.Fatal("duplicate report id should fail")
		}
		got, err := s.GetReport(ctx, r.ID)
		if err != nil || got.Username != "diego" || !got.CreatedAt.Equal(at) {
			t.Fatalf("GetReport = %+v, %v", got, err)
		}
		if !jsonEqual(t, got.Data, r.Data) {
			t.Fatalf("data = %s, want %s", got.Data, r.Data)
		}
	})
}

func TestMemoryStore(t *testing.T) { runSuite(t, NewMemory()) }

func TestSplitStatements(t *testing.T) {
	stmts := splitStatements(schema)
	if len(stmts) != 5 {
		t.Fatalf("got %d statements, want 5", len(stmts))
	}
	for _, s := range stmts {
		if s == "" || s[len(s)-1] == ';' {
			t.Errorf("bad statement %q", s)
		}
	}
}
