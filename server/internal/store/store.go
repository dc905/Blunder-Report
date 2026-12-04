// Package store persists cached Chess.com archives and shared reports.
// MySQL is used in production (mysql.go); Memory is a drop-in for tests.
package store

import (
	"context"
	"errors"
	"time"

	"github.com/dc905/blunder-report/server/internal/chesscom"
)

// ErrNotFound is returned when a report doesn't exist.
var ErrNotFound = errors.New("store: not found")

// Month is a cached monthly archive for one player.
type Month struct {
	Username     string // lowercase
	Year, Month  int
	ETag         string
	LastModified string
	FetchedAt    time.Time
	Games        []chesscom.Game
}

// Archives is a player's cached list of monthly archives.
type Archives struct {
	Months    []chesscom.Month
	FetchedAt time.Time
}

// Report is a shareable snapshot of computed stats.
type Report struct {
	ID        string
	Username  string
	Data      []byte // JSON object
	CreatedAt time.Time
}

// Store is everything the server needs from the database.
type Store interface {
	// GetArchives returns the cached archive list, or nil if we've never fetched it.
	GetArchives(ctx context.Context, username string) (*Archives, error)
	PutArchives(ctx context.Context, username string, a Archives) error

	// GetMonth returns a cached month with its games, or nil if not cached.
	GetMonth(ctx context.Context, username string, year, month int) (*Month, error)
	// PutMonth replaces a cached month and its games.
	PutMonth(ctx context.Context, m Month) error
	// TouchMonth records that a cached month was confirmed unchanged (HTTP 304).
	TouchMonth(ctx context.Context, username string, year, month int, at time.Time) error

	CreateReport(ctx context.Context, r Report) error
	GetReport(ctx context.Context, id string) (*Report, error)
}
