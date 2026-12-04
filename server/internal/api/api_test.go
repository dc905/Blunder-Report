package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/dc905/blunder-report/server/internal/chesscom"
	"github.com/dc905/blunder-report/server/internal/games"
	"github.com/dc905/blunder-report/server/internal/store"
)

type fakeGames struct {
	err       error
	gotMonths int
	gotUser   string
}

func (f *fakeGames) RecentGames(_ context.Context, username string, months int) ([]chesscom.Game, games.Stats, error) {
	f.gotUser, f.gotMonths = username, months
	if f.err != nil {
		return nil, games.Stats{}, f.err
	}
	return []chesscom.Game{{URL: "g1", EndTime: 1}}, games.Stats{MonthsFromCache: 2, MonthsFetched: 1}, nil
}

const site = "https://dc905.github.io"

func newTestServer(t *testing.T, g *fakeGames) (http.Handler, *store.Memory) {
	t.Helper()
	st := store.NewMemory()
	h := New(Config{Games: g, Store: st, AllowedOrigins: []string{site, "http://localhost:5173"},
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	return h, st
}

func do(h http.Handler, method, path, body string, headers ...string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Origin", site)
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestGamesEndpoint(t *testing.T) {
	g := &fakeGames{}
	h, _ := newTestServer(t, g)
	rec := do(h, "GET", "/api/players/Diego_C/games?months=6", "")
	if rec.Code != 200 {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body)
	}
	if g.gotUser != "Diego_C" || g.gotMonths != 6 {
		t.Errorf("called with %q, %d", g.gotUser, g.gotMonths)
	}
	var body struct{ Games []chesscom.Game }
	json.Unmarshal(rec.Body.Bytes(), &body)
	if len(body.Games) != 1 || body.Games[0].URL != "g1" {
		t.Errorf("body = %s", rec.Body)
	}
	if got := rec.Header().Get("X-Cache"); got != "cached=2; revalidated=0; fetched=1" {
		t.Errorf("X-Cache = %q", got)
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != site {
		t.Errorf("missing CORS header")
	}
}

func TestGamesEndpointValidation(t *testing.T) {
	h, _ := newTestServer(t, &fakeGames{})
	for _, path := range []string{
		"/api/players/ab/games",              // too short
		"/api/players/bad%20name/games",      // invalid characters
		"/api/players/diego/games?months=0",  // out of range
		"/api/players/diego/games?months=13", // out of range
		"/api/players/diego/games?months=x",
	} {
		if rec := do(h, "GET", path, ""); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", path, rec.Code)
		}
	}
}

func TestGamesEndpointErrors(t *testing.T) {
	h, _ := newTestServer(t, &fakeGames{err: chesscom.ErrNotFound})
	if rec := do(h, "GET", "/api/players/nobody/games", ""); rec.Code != 404 {
		t.Errorf("not found: status = %d", rec.Code)
	}
	h, _ = newTestServer(t, &fakeGames{err: errors.New("chesscom: status 500")})
	rec := do(h, "GET", "/api/players/diego/games", "")
	if rec.Code != 502 || strings.Contains(rec.Body.String(), "500") {
		t.Errorf("upstream error: status = %d, body = %s", rec.Code, rec.Body)
	}
}

func TestReportsRoundTrip(t *testing.T) {
	h, _ := newTestServer(t, &fakeGames{})
	rec := do(h, "POST", "/api/reports", `{"username":"Diego","data":{"overall":{"games":120}}}`)
	if rec.Code != 201 {
		t.Fatalf("create: status = %d: %s", rec.Code, rec.Body)
	}
	var created struct{ ID string }
	json.Unmarshal(rec.Body.Bytes(), &created)
	if !reportIDRE.MatchString(created.ID) {
		t.Fatalf("id = %q", created.ID)
	}

	rec = do(h, "GET", "/api/reports/"+created.ID, "")
	if rec.Code != 200 {
		t.Fatalf("get: status = %d", rec.Code)
	}
	var got struct {
		Username string
		Data     map[string]map[string]float64
	}
	json.Unmarshal(rec.Body.Bytes(), &got)
	if got.Username != "diego" || got.Data["overall"]["games"] != 120 {
		t.Errorf("got %s", rec.Body)
	}
	if !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
		t.Errorf("shared reports should be cacheable")
	}
}

func TestReportsValidation(t *testing.T) {
	h, _ := newTestServer(t, &fakeGames{})
	cases := map[string]int{
		`not json`:                             400,
		`{"username":"x","data":{}}`:           400, // username too short
		`{"username":"diego","data":[1,2]}`:    400, // data must be an object
		`{"username":"diego"}`:                 400,
		`{"username":"diego","data":"string"}`: 400,
		`{"username":"diego","data":{"pad":"` + strings.Repeat("x", 40000) + `"}}`: 413,
	}
	for body, want := range cases {
		if rec := do(h, "POST", "/api/reports", body); rec.Code != want {
			t.Errorf("%.40s…: status = %d, want %d", body, rec.Code, want)
		}
	}
	if rec := do(h, "GET", "/api/reports/nope", ""); rec.Code != 404 {
		t.Errorf("bad id: status = %d", rec.Code)
	}
	if rec := do(h, "GET", "/api/reports/AAAAAAAAAA", ""); rec.Code != 404 {
		t.Errorf("missing id: status = %d", rec.Code)
	}
}

func TestCORSPreflight(t *testing.T) {
	h, _ := newTestServer(t, &fakeGames{})
	if rec := do(h, "OPTIONS", "/api/reports", ""); rec.Code != 204 || rec.Header().Get("Access-Control-Allow-Methods") == "" {
		t.Errorf("allowed origin: status = %d", rec.Code)
	}
	if rec := do(h, "OPTIONS", "/api/reports", "", "Origin", "https://evil.example"); rec.Code != 403 {
		t.Errorf("other origin: status = %d", rec.Code)
	}
	if rec := do(h, "GET", "/api/players/diego/games", "", "Origin", "https://evil.example"); rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Errorf("other origin must not get CORS headers")
	}
}

func TestRateLimitPerVisitor(t *testing.T) {
	h, _ := newTestServer(t, &fakeGames{})
	ok := 0
	for i := 0; i < 25; i++ {
		req := httptest.NewRequest("GET", "/api/players/diego/games", nil)
		req.RemoteAddr = "203.0.113.7:1234"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code == 200 {
			ok++
		} else if rec.Code != 429 {
			t.Fatalf("status = %d", rec.Code)
		}
	}
	if ok != 20 {
		t.Errorf("allowed %d requests in a burst, want 20", ok)
	}
	// Another visitor is unaffected.
	req := httptest.NewRequest("GET", "/api/players/diego/games", nil)
	req.RemoteAddr = "198.51.100.2:999"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Errorf("second visitor: status = %d", rec.Code)
	}
}

func TestLimiterRefills(t *testing.T) {
	l := newLimiter(2, time.Minute)
	t0 := time.Unix(0, 0)
	if !l.allow("a", t0) || !l.allow("a", t0) || l.allow("a", t0) {
		t.Fatal("burst of 2 expected")
	}
	if !l.allow("a", t0.Add(31*time.Second)) {
		t.Fatal("one token should refill after 30s")
	}
}

func TestHealth(t *testing.T) {
	st := store.NewMemory()
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(Config{Games: &fakeGames{}, Store: st, Logger: quiet, Ping: func(context.Context) error { return nil }})
	if rec := do(h, "GET", "/healthz", ""); rec.Code != 200 {
		t.Errorf("healthy: %d", rec.Code)
	}
	h = New(Config{Games: &fakeGames{}, Store: st, Logger: quiet, Ping: func(context.Context) error { return errors.New("down") }})
	if rec := do(h, "GET", "/healthz", ""); rec.Code != 503 {
		t.Errorf("db down: %d", rec.Code)
	}
}
