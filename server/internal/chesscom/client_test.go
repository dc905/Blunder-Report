package chesscom

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func newServer(t *testing.T, h http.HandlerFunc) (*Client, *httptest.Server) {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return &Client{BaseURL: srv.URL, UserAgent: "BlunderReport-test (contact: test@example.com)", RetryDelay: 1}, srv
}

func TestArchivesSendsUserAgentAndParsesMonths(t *testing.T) {
	var gotUA, gotPath string
	var c *Client
	c, srv := newServer(t, func(w http.ResponseWriter, r *http.Request) {
		gotUA, gotPath = r.UserAgent(), r.URL.Path
		w.Write([]byte(`{"archives":["` + c.BaseURL + `/player/diego/games/2026/10","` + c.BaseURL + `/player/diego/games/2026/11"]}`))
	})
	_ = srv
	months, err := c.Archives(context.Background(), "Diego")
	if err != nil {
		t.Fatal(err)
	}
	if gotPath != "/player/diego/games/archives" {
		t.Errorf("path = %q, want lowercase username", gotPath)
	}
	if !strings.Contains(gotUA, "contact:") {
		t.Errorf("User-Agent = %q, want contact info", gotUA)
	}
	if len(months) != 2 || months[1].Year != 2026 || months[1].Month != 11 {
		t.Errorf("months = %+v", months)
	}
}

func TestArchivesNotFound(t *testing.T) {
	c, _ := newServer(t, func(w http.ResponseWriter, r *http.Request) { http.NotFound(w, r) })
	if _, err := c.Archives(context.Background(), "nobody"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
}

func TestArchivesRejectsForeignURLs(t *testing.T) {
	c, _ := newServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"archives":["https://evil.example/player/x/games/2026/11"]}`))
	})
	if _, err := c.Archives(context.Background(), "x"); err == nil {
		t.Fatal("expected an error for an archive URL on another host")
	}
}

func TestMonthGamesConditionalRequest(t *testing.T) {
	c, _ := newServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("If-None-Match") == `"v1"` {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", `"v1"`)
		w.Header().Set("Last-Modified", "Mon, 30 Nov 2026 10:00:00 GMT")
		w.Write([]byte(`{"games":[{"url":"g1","end_time":10,"time_class":"blitz","rules":"chess","white":{"username":"Diego","rating":1200,"result":"win"},"black":{"username":"x","rating":1190,"result":"resigned"}}]}`))
	})
	m := Month{Year: 2026, Month: 11, URL: c.BaseURL + "/player/diego/games/2026/11"}

	first, err := c.MonthGames(context.Background(), m, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if first.NotModified || len(first.Games) != 1 || first.ETag != `"v1"` || first.Games[0].White.Rating != 1200 {
		t.Fatalf("first = %+v", first)
	}

	second, err := c.MonthGames(context.Background(), m, first.ETag, first.LastModified)
	if err != nil {
		t.Fatal(err)
	}
	if !second.NotModified || second.ETag != `"v1"` {
		t.Fatalf("second = %+v, want NotModified with the same ETag", second)
	}
}

func TestRetriesOnceOn429(t *testing.T) {
	var calls atomic.Int32
	c, _ := newServer(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		w.Write([]byte(`{"archives":[]}`))
	})
	if _, err := c.Archives(context.Background(), "x"); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 2 {
		t.Fatalf("calls = %d, want 2", calls.Load())
	}
}
