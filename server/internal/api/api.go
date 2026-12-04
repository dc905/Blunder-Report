// Package api is the HTTP layer: routing, input validation, CORS and rate limiting.
package api

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dc905/blunder-report/server/internal/chesscom"
	"github.com/dc905/blunder-report/server/internal/games"
	"github.com/dc905/blunder-report/server/internal/store"
)

// GameSource is what the games endpoint needs (games.Service in production).
type GameSource interface {
	RecentGames(ctx context.Context, username string, months int) ([]chesscom.Game, games.Stats, error)
}

type Config struct {
	Games          GameSource
	Store          store.Store
	AllowedOrigins []string
	// Trust the first X-Forwarded-For address (set when running behind a hosting proxy).
	TrustProxy bool
	// Ping checks the database for /healthz. Optional.
	Ping   func(context.Context) error
	Logger *slog.Logger
	Now    func() time.Time
}

const (
	maxReportBytes = 32 << 10
	maxMonths      = 12
)

var usernameRE = regexp.MustCompile(`^[A-Za-z0-9_-]{3,50}$`)
var reportIDRE = regexp.MustCompile(`^[A-Za-z0-9]{10}$`)

// New returns the server's handler.
func New(cfg Config) http.Handler {
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	h := &handler{cfg: cfg,
		// Loading games can mean several Chess.com requests; reports are tiny writes.
		gamesLimit:  newLimiter(20, time.Minute),
		reportLimit: newLimiter(10, time.Minute),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", h.health)
	mux.HandleFunc("GET /api/players/{username}/games", h.limit(h.gamesLimit, h.recentGames))
	mux.HandleFunc("POST /api/reports", h.limit(h.reportLimit, h.createReport))
	mux.HandleFunc("GET /api/reports/{id}", h.getReport)
	return h.cors(mux)
}

type handler struct {
	cfg         Config
	gamesLimit  *limiter
	reportLimit *limiter
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (h *handler) cors(next http.Handler) http.Handler {
	allowed := map[string]bool{}
	for _, o := range h.cfg.AllowedOrigins {
		allowed[strings.TrimSpace(o)] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && allowed[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			w.Header().Set("Access-Control-Expose-Headers", "X-Cache")
			w.Header().Add("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			if origin != "" && allowed[origin] {
				w.WriteHeader(http.StatusNoContent)
			} else {
				w.WriteHeader(http.StatusForbidden)
			}
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (h *handler) clientIP(r *http.Request) string {
	if h.cfg.TrustProxy {
		if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
			return strings.TrimSpace(strings.Split(fwd, ",")[0])
		}
	}
	host := r.RemoteAddr
	if i := strings.LastIndex(host, ":"); i >= 0 {
		host = host[:i]
	}
	return host
}

func (h *handler) limit(l *limiter, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !l.allow(h.clientIP(r), h.cfg.Now()) {
			w.Header().Set("Retry-After", "60")
			writeError(w, http.StatusTooManyRequests, "Too many requests. Try again in a minute.")
			return
		}
		next(w, r)
	}
}

func (h *handler) health(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Ping != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := h.cfg.Ping(ctx); err != nil {
			h.cfg.Logger.Error("health check failed", "err", err)
			writeError(w, http.StatusServiceUnavailable, "database unavailable")
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *handler) recentGames(w http.ResponseWriter, r *http.Request) {
	username := r.PathValue("username")
	if !usernameRE.MatchString(username) {
		writeError(w, http.StatusBadRequest, "Invalid username.")
		return
	}
	months := 3
	if v := r.URL.Query().Get("months"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxMonths {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("months must be between 1 and %d.", maxMonths))
			return
		}
		months = n
	}
	list, stats, err := h.cfg.Games.RecentGames(r.Context(), username, months)
	switch {
	case errors.Is(err, chesscom.ErrNotFound):
		writeError(w, http.StatusNotFound, fmt.Sprintf("No Chess.com player called %q.", username))
		return
	case err != nil:
		h.cfg.Logger.Error("recent games failed", "username", username, "err", err)
		writeError(w, http.StatusBadGateway, "Could not load games from Chess.com. Try again later.")
		return
	}
	if list == nil {
		list = []chesscom.Game{}
	}
	h.cfg.Logger.Info("games served", "username", strings.ToLower(username), "months", months, "games", len(list),
		"cached", stats.MonthsFromCache, "revalidated", stats.MonthsRevalidated, "fetched", stats.MonthsFetched)
	w.Header().Set("X-Cache", fmt.Sprintf("cached=%d; revalidated=%d; fetched=%d", stats.MonthsFromCache, stats.MonthsRevalidated, stats.MonthsFetched))
	writeJSON(w, http.StatusOK, map[string]any{"games": list})
}

type createReportRequest struct {
	Username string          `json:"username"`
	Data     json.RawMessage `json:"data"`
}

func (h *handler) createReport(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxReportBytes+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "Could not read the request.")
		return
	}
	if len(body) > maxReportBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "Report too large.")
		return
	}
	var req createReportRequest
	if err := json.Unmarshal(body, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Body must be JSON.")
		return
	}
	if !usernameRE.MatchString(req.Username) {
		writeError(w, http.StatusBadRequest, "Invalid username.")
		return
	}
	var obj map[string]any
	if err := json.Unmarshal(req.Data, &obj); err != nil || obj == nil {
		writeError(w, http.StatusBadRequest, "data must be a JSON object.")
		return
	}
	for attempt := 0; attempt < 3; attempt++ {
		id, err := newID()
		if err != nil {
			break
		}
		err = h.cfg.Store.CreateReport(r.Context(), store.Report{
			ID: id, Username: strings.ToLower(req.Username), Data: req.Data, CreatedAt: h.cfg.Now().UTC(),
		})
		if err == nil {
			writeJSON(w, http.StatusCreated, map[string]string{"id": id})
			return
		}
		h.cfg.Logger.Warn("create report failed", "attempt", attempt, "err", err)
	}
	writeError(w, http.StatusInternalServerError, "Could not save the report.")
}

func (h *handler) getReport(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !reportIDRE.MatchString(id) {
		writeError(w, http.StatusNotFound, "Report not found.")
		return
	}
	rep, err := h.cfg.Store.GetReport(r.Context(), id)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "Report not found.")
		return
	case err != nil:
		h.cfg.Logger.Error("get report failed", "id", id, "err", err)
		writeError(w, http.StatusInternalServerError, "Could not load the report.")
		return
	}
	// Shared reports never change, so browsers and CDNs can keep them.
	w.Header().Set("Cache-Control", "public, max-age=86400, immutable")
	writeJSON(w, http.StatusOK, map[string]any{
		"id": rep.ID, "username": rep.Username, "createdAt": rep.CreatedAt.UTC().Format(time.RFC3339), "data": json.RawMessage(rep.Data),
	})
}

const idAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

// newID returns 10 random base-62 characters (about 59 bits): unguessable enough for share links.
func newID() (string, error) {
	b := make([]byte, 10)
	max := big.NewInt(int64(len(idAlphabet)))
	for i := range b {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		b[i] = idAlphabet[n.Int64()]
	}
	return string(b), nil
}
