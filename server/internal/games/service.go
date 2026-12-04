// Package games serves a player's recent games from the MySQL cache, going to
// Chess.com only when the cache can't answer:
//
//   - Past months never change once they're over, so a copy fetched after the
//     month ended is reused forever.
//   - The current month (and a past month last fetched while it was still
//     running) is re-checked after a short TTL, with a conditional request,
//     so an unchanged archive costs one cheap 304.
package games

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/dc905/blunder-report/server/internal/chesscom"
	"github.com/dc905/blunder-report/server/internal/store"
)

// Source is the part of the Chess.com client the service needs (a fake in tests).
type Source interface {
	Archives(ctx context.Context, username string) ([]chesscom.Month, error)
	MonthGames(ctx context.Context, m chesscom.Month, etag, lastModified string) (chesscom.MonthResult, error)
}

type Service struct {
	Store  store.Store
	Source Source
	// How long a cached archive list or current month is trusted before re-checking. Default 10 minutes.
	TTL time.Duration
	Now func() time.Time
}

// Stats describes how a request was served, for logs and the X-Cache header.
type Stats struct {
	MonthsFromCache   int // served from MySQL without contacting Chess.com
	MonthsRevalidated int // Chess.com said "not modified" (304)
	MonthsFetched     int // downloaded from Chess.com
}

func (s *Service) ttl() time.Duration {
	if s.TTL > 0 {
		return s.TTL
	}
	return 10 * time.Minute
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}

// RecentGames returns the player's games from their last `months` monthly archives, oldest first.
func (s *Service) RecentGames(ctx context.Context, username string, months int) ([]chesscom.Game, Stats, error) {
	username = strings.ToLower(username)
	var stats Stats
	archives, err := s.archives(ctx, username)
	if err != nil {
		return nil, stats, err
	}
	if len(archives) > months {
		archives = archives[len(archives)-months:]
	}

	var all []chesscom.Game
	for _, m := range archives {
		games, how, err := s.month(ctx, username, m)
		if err != nil {
			return nil, stats, err
		}
		switch how {
		case fromCache:
			stats.MonthsFromCache++
		case revalidated:
			stats.MonthsRevalidated++
		case fetched:
			stats.MonthsFetched++
		}
		all = append(all, games...)
	}
	sort.SliceStable(all, func(i, j int) bool { return all[i].EndTime < all[j].EndTime })
	return all, stats, nil
}

func (s *Service) archives(ctx context.Context, username string) ([]chesscom.Month, error) {
	cached, err := s.Store.GetArchives(ctx, username)
	if err != nil {
		return nil, err
	}
	if cached != nil && s.now().Sub(cached.FetchedAt) < s.ttl() {
		return cached.Months, nil
	}
	months, err := s.Source.Archives(ctx, username)
	if err != nil {
		return nil, err
	}
	if err := s.Store.PutArchives(ctx, username, store.Archives{Months: months, FetchedAt: s.now()}); err != nil {
		return nil, err
	}
	return months, nil
}

type source int

const (
	fromCache source = iota
	revalidated
	fetched
)

// monthEnd is the first instant after the archive's month.
func monthEnd(year, month int) time.Time {
	return time.Date(year, time.Month(month)+1, 1, 0, 0, 0, 0, time.UTC)
}

func (s *Service) month(ctx context.Context, username string, m chesscom.Month) ([]chesscom.Game, source, error) {
	cached, err := s.Store.GetMonth(ctx, username, m.Year, m.Month)
	if err != nil {
		return nil, 0, err
	}
	now := s.now()
	if cached != nil {
		// Fetched after the month ended: final. (An hour's grace covers games that end right at midnight.)
		final := cached.FetchedAt.After(monthEnd(m.Year, m.Month).Add(time.Hour))
		fresh := now.Sub(cached.FetchedAt) < s.ttl()
		if final || fresh {
			return cached.Games, fromCache, nil
		}
	}

	var etag, lastModified string
	if cached != nil {
		etag, lastModified = cached.ETag, cached.LastModified
	}
	res, err := s.Source.MonthGames(ctx, m, etag, lastModified)
	if err != nil {
		return nil, 0, err
	}
	if res.NotModified && cached != nil {
		if err := s.Store.TouchMonth(ctx, username, m.Year, m.Month, now); err != nil {
			return nil, 0, err
		}
		return cached.Games, revalidated, nil
	}
	if err := s.Store.PutMonth(ctx, store.Month{
		Username: username, Year: m.Year, Month: m.Month,
		ETag: res.ETag, LastModified: res.LastModified, FetchedAt: now, Games: res.Games,
	}); err != nil {
		return nil, 0, err
	}
	return res.Games, fetched, nil
}
