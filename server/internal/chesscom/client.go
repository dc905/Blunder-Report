// Package chesscom is a small client for the Chess.com Published-Data API.
// It follows the API's guidelines: a descriptive User-Agent with contact info,
// one request at a time, and conditional requests (ETag / Last-Modified) so
// unchanged archives cost Chess.com almost nothing.
package chesscom

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// ErrNotFound means the player doesn't exist on Chess.com.
var ErrNotFound = errors.New("chesscom: player not found")

// Player is one side of a game.
type Player struct {
	Username string `json:"username"`
	Rating   int    `json:"rating"`
	Result   string `json:"result"`
}

// Game holds the fields Blunder Report uses, in the same JSON shape as the API.
type Game struct {
	URL         string `json:"url"`
	EndTime     int64  `json:"end_time"`
	TimeClass   string `json:"time_class"`
	TimeControl string `json:"time_control"`
	Rated       bool   `json:"rated"`
	Rules       string `json:"rules"`
	ECO         string `json:"eco,omitempty"`
	PGN         string `json:"pgn,omitempty"`
	White       Player `json:"white"`
	Black       Player `json:"black"`
}

// Month identifies one monthly archive.
type Month struct {
	Year  int
	Month int
	URL   string
}

// MonthResult is a fetched monthly archive. NotModified means the cached copy is still current.
type MonthResult struct {
	Games        []Game
	ETag         string
	LastModified string
	NotModified  bool
}

// Client talks to the API. The zero value is not usable: set UserAgent at least.
type Client struct {
	BaseURL    string        // default https://api.chess.com/pub
	UserAgent  string        // e.g. "BlunderReport/1.0 (contact: you@example.com)"
	HTTP       *http.Client  // default: 15s timeout
	RetryDelay time.Duration // wait before retrying a 429; default 2s
}

func (c *Client) base() string {
	if c.BaseURL != "" {
		return strings.TrimRight(c.BaseURL, "/")
	}
	return "https://api.chess.com/pub"
}

func (c *Client) httpClient() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return &http.Client{Timeout: 15 * time.Second}
}

// get performs a GET with one retry on 429 (the API asks clients to back off rather than hammer it).
func (c *Client) get(ctx context.Context, url string, headers map[string]string) (*http.Response, error) {
	delay := c.RetryDelay
	if delay == 0 {
		delay = 2 * time.Second
	}
	for attempt := 0; ; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", c.UserAgent)
		req.Header.Set("Accept", "application/json")
		for k, v := range headers {
			if v != "" {
				req.Header.Set(k, v)
			}
		}
		res, err := c.httpClient().Do(req)
		if err != nil {
			return nil, err
		}
		if res.StatusCode == http.StatusTooManyRequests && attempt == 0 {
			res.Body.Close()
			select {
			case <-time.After(delay):
				continue
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		return res, nil
	}
}

// Archives lists a player's monthly archives, oldest first.
func (c *Client) Archives(ctx context.Context, username string) ([]Month, error) {
	res, err := c.get(ctx, fmt.Sprintf("%s/player/%s/games/archives", c.base(), strings.ToLower(username)), nil)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusNotFound:
		return nil, ErrNotFound
	case res.StatusCode != http.StatusOK:
		return nil, fmt.Errorf("chesscom: archives: status %d", res.StatusCode)
	}
	var body struct {
		Archives []string `json:"archives"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("chesscom: archives: %w", err)
	}
	months := make([]Month, 0, len(body.Archives))
	for _, u := range body.Archives {
		m, err := c.parseArchiveURL(u)
		if err != nil {
			return nil, err
		}
		months = append(months, m)
	}
	return months, nil
}

// parseArchiveURL reads ".../games/2026/11" and refuses URLs outside the API, so a
// bad response can't make the server fetch arbitrary hosts.
func (c *Client) parseArchiveURL(u string) (Month, error) {
	if !strings.HasPrefix(u, c.base()+"/player/") {
		return Month{}, fmt.Errorf("chesscom: unexpected archive url %q", u)
	}
	parts := strings.Split(strings.TrimRight(u, "/"), "/")
	if len(parts) < 2 {
		return Month{}, fmt.Errorf("chesscom: bad archive url %q", u)
	}
	year, err1 := strconv.Atoi(parts[len(parts)-2])
	month, err2 := strconv.Atoi(parts[len(parts)-1])
	if err1 != nil || err2 != nil || month < 1 || month > 12 || year < 2000 {
		return Month{}, fmt.Errorf("chesscom: bad archive url %q", u)
	}
	return Month{Year: year, Month: month, URL: u}, nil
}

// MonthGames fetches one monthly archive. Pass the ETag / Last-Modified from a cached
// copy to get NotModified instead of the full body when nothing changed.
func (c *Client) MonthGames(ctx context.Context, m Month, etag, lastModified string) (MonthResult, error) {
	res, err := c.get(ctx, m.URL, map[string]string{"If-None-Match": etag, "If-Modified-Since": lastModified})
	if err != nil {
		return MonthResult{}, err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusNotModified:
		return MonthResult{NotModified: true, ETag: etag, LastModified: lastModified}, nil
	case http.StatusOK:
	default:
		return MonthResult{}, fmt.Errorf("chesscom: %d/%02d: status %d", m.Year, m.Month, res.StatusCode)
	}
	var body struct {
		Games []Game `json:"games"`
	}
	// Very active players can have thousands of games a month; 64 MB is a generous cap.
	if err := json.NewDecoder(io.LimitReader(res.Body, 64<<20)).Decode(&body); err != nil {
		return MonthResult{}, fmt.Errorf("chesscom: %d/%02d: %w", m.Year, m.Month, err)
	}
	return MonthResult{Games: body.Games, ETag: res.Header.Get("ETag"), LastModified: res.Header.Get("Last-Modified")}, nil
}
