package games

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/dc905/blunder-report/server/internal/chesscom"
	"github.com/dc905/blunder-report/server/internal/store"
)

// fakeSource pretends to be Chess.com and counts calls.
type fakeSource struct {
	months        []chesscom.Month
	games         map[string][]chesscom.Game // by month URL
	etags         map[string]string
	archiveCalls  int
	monthCalls    map[string]int
	notModified   map[string]int
	archivesError error
}

func newFake() *fakeSource {
	return &fakeSource{games: map[string][]chesscom.Game{}, etags: map[string]string{}, monthCalls: map[string]int{}, notModified: map[string]int{}}
}

func (f *fakeSource) addMonth(year, month int, endTimes ...int64) {
	url := fmt.Sprintf("https://api.chess.com/pub/player/diego/games/%d/%02d", year, month)
	f.months = append(f.months, chesscom.Month{Year: year, Month: month, URL: url})
	for _, t := range endTimes {
		f.games[url] = append(f.games[url], chesscom.Game{URL: fmt.Sprintf("g%d", t), EndTime: t, Rules: "chess"})
	}
	f.etags[url] = fmt.Sprintf(`"%d-%d"`, year, month)
}

func (f *fakeSource) Archives(context.Context, string) ([]chesscom.Month, error) {
	f.archiveCalls++
	return f.months, f.archivesError
}

func (f *fakeSource) MonthGames(_ context.Context, m chesscom.Month, etag, _ string) (chesscom.MonthResult, error) {
	f.monthCalls[m.URL]++
	if etag != "" && etag == f.etags[m.URL] {
		f.notModified[m.URL]++
		return chesscom.MonthResult{NotModified: true, ETag: etag}, nil
	}
	return chesscom.MonthResult{Games: f.games[m.URL], ETag: f.etags[m.URL]}, nil
}

type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

func setup() (*Service, *fakeSource, *clock) {
	f := newFake()
	f.addMonth(2026, 9, 30, 10)
	f.addMonth(2026, 10, 40)
	f.addMonth(2026, 11, 50, 60)
	c := &clock{t: time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC)}
	return &Service{Store: store.NewMemory(), Source: f, TTL: 10 * time.Minute, Now: c.now}, f, c
}

func endTimes(games []chesscom.Game) []int64 {
	out := make([]int64, len(games))
	for i, g := range games {
		out[i] = g.EndTime
	}
	return out
}

func TestFirstRequestFetchesAndSortsLastNMonths(t *testing.T) {
	s, f, _ := setup()
	games, stats, err := s.RecentGames(context.Background(), "Diego", 2)
	if err != nil {
		t.Fatal(err)
	}
	if got := fmt.Sprint(endTimes(games)); got != "[40 50 60]" {
		t.Errorf("games = %s, want the last 2 months oldest first", got)
	}
	if stats != (Stats{MonthsFetched: 2}) {
		t.Errorf("stats = %+v", stats)
	}
	if f.archiveCalls != 1 {
		t.Errorf("archive calls = %d", f.archiveCalls)
	}
}

func TestPastMonthsComeFromCacheForever(t *testing.T) {
	s, f, c := setup()
	ctx := context.Background()
	// First visit in December: October and November are both over.
	c.t = time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)
	if _, _, err := s.RecentGames(ctx, "diego", 2); err != nil {
		t.Fatal(err)
	}
	// A month later, past months are still served from MySQL without asking Chess.com.
	c.t = c.t.AddDate(0, 1, 0)
	_, stats, err := s.RecentGames(ctx, "diego", 2)
	if err != nil {
		t.Fatal(err)
	}
	if stats != (Stats{MonthsFromCache: 2}) {
		t.Errorf("stats = %+v, want both months from cache", stats)
	}
	for url, n := range f.monthCalls {
		if n != 1 {
			t.Errorf("%s fetched %d times, want 1", url, n)
		}
	}
	if f.archiveCalls != 2 {
		t.Errorf("archive list should be re-checked after the TTL: %d calls", f.archiveCalls)
	}
}

func TestCurrentMonthIsRevalidatedAfterTTL(t *testing.T) {
	s, f, c := setup()
	ctx := context.Background()
	if _, _, err := s.RecentGames(ctx, "diego", 1); err != nil {
		t.Fatal(err)
	}
	// Within the TTL: no request at all.
	c.t = c.t.Add(5 * time.Minute)
	_, stats, _ := s.RecentGames(ctx, "diego", 1)
	if stats != (Stats{MonthsFromCache: 1}) {
		t.Errorf("within TTL: stats = %+v", stats)
	}
	// After the TTL, unchanged: one conditional request answered with 304.
	c.t = c.t.Add(10 * time.Minute)
	games, stats, _ := s.RecentGames(ctx, "diego", 1)
	if stats != (Stats{MonthsRevalidated: 1}) || len(games) != 2 {
		t.Errorf("after TTL: stats = %+v, games = %d", stats, len(games))
	}
	url := f.months[2].URL
	if f.notModified[url] != 1 {
		t.Errorf("expected one 304 for %s", url)
	}
	// New game played: Chess.com returns a new ETag and the new game shows up.
	f.games[url] = append(f.games[url], chesscom.Game{URL: "g70", EndTime: 70})
	f.etags[url] = `"changed"`
	c.t = c.t.Add(11 * time.Minute)
	games, stats, _ = s.RecentGames(ctx, "diego", 1)
	if stats != (Stats{MonthsFetched: 1}) || fmt.Sprint(endTimes(games)) != "[50 60 70]" {
		t.Errorf("after a new game: stats = %+v, games = %v", stats, endTimes(games))
	}
}

func TestMonthFetchedWhileRunningIsRefetchedOnceAfterItEnds(t *testing.T) {
	s, f, c := setup()
	ctx := context.Background()
	s.RecentGames(ctx, "diego", 1) // November, fetched on Nov 20
	c.t = time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	s.RecentGames(ctx, "diego", 1) // re-checked (304) after the month ended: now final
	c.t = c.t.AddDate(0, 0, 7)
	_, stats, _ := s.RecentGames(ctx, "diego", 1)
	if stats != (Stats{MonthsFromCache: 1}) {
		t.Errorf("stats = %+v, want November final and cached", stats)
	}
	if n := f.monthCalls[f.months[2].URL]; n != 2 {
		t.Errorf("November requested %d times, want 2", n)
	}
}

func TestErrorsPropagate(t *testing.T) {
	s, f, _ := setup()
	f.archivesError = chesscom.ErrNotFound
	if _, _, err := s.RecentGames(context.Background(), "nobody", 3); !errors.Is(err, chesscom.ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
}
