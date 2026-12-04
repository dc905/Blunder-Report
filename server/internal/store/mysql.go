package store

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/dc905/blunder-report/server/internal/chesscom"
)

//go:embed schema.sql
var schema string

// MySQL is the production Store. It only uses database/sql: the driver is
// registered by the main package, so this package builds and tests without it.
type MySQL struct {
	DB *sql.DB
}

// Migrate creates the tables if they don't exist.
func (s *MySQL) Migrate(ctx context.Context) error {
	for _, stmt := range splitStatements(schema) {
		if _, err := s.DB.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("store: migrate: %w\n%s", err, stmt)
		}
	}
	return nil
}

// splitStatements splits the schema on ";" at line ends, dropping comments.
func splitStatements(sqlText string) []string {
	var out []string
	var cur strings.Builder
	for _, line := range strings.Split(sqlText, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "--") {
			continue
		}
		if i := strings.Index(line, " -- "); i >= 0 {
			line = line[:i]
		}
		cur.WriteString(line)
		cur.WriteString("\n")
		if strings.HasSuffix(strings.TrimSpace(line), ";") {
			out = append(out, strings.TrimSuffix(strings.TrimSpace(cur.String()), ";"))
			cur.Reset()
		}
	}
	return out
}

func (s *MySQL) ensurePlayer(ctx context.Context, q interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, username string) error {
	_, err := q.ExecContext(ctx,
		`INSERT INTO players (username, created_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE username = username`,
		username, time.Now().UTC())
	return err
}

func (s *MySQL) GetArchives(ctx context.Context, username string) (*Archives, error) {
	var raw sql.NullString
	var fetched sql.NullTime
	err := s.DB.QueryRowContext(ctx,
		`SELECT archives_json, archives_fetched_at FROM players WHERE username = ?`, username).Scan(&raw, &fetched)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !raw.Valid) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var months []chesscom.Month
	if err := json.Unmarshal([]byte(raw.String), &months); err != nil {
		return nil, fmt.Errorf("store: archives for %s: %w", username, err)
	}
	return &Archives{Months: months, FetchedAt: fetched.Time}, nil
}

func (s *MySQL) PutArchives(ctx context.Context, username string, a Archives) error {
	raw, err := json.Marshal(a.Months)
	if err != nil {
		return err
	}
	_, err = s.DB.ExecContext(ctx,
		`INSERT INTO players (username, archives_json, archives_fetched_at, created_at) VALUES (?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE archives_json = VALUES(archives_json), archives_fetched_at = VALUES(archives_fetched_at)`,
		username, string(raw), a.FetchedAt.UTC(), time.Now().UTC())
	return err
}

func (s *MySQL) GetMonth(ctx context.Context, username string, year, month int) (*Month, error) {
	m := Month{Username: username, Year: year, Month: month}
	err := s.DB.QueryRowContext(ctx,
		`SELECT etag, last_modified, fetched_at FROM archive_months WHERE username = ? AND year = ? AND month = ?`,
		username, year, month).Scan(&m.ETag, &m.LastModified, &m.FetchedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT g.url, g.end_time, g.time_class, g.time_control, g.rated, g.rules, g.eco_url,
		       g.white_username, g.white_rating, g.white_result,
		       g.black_username, g.black_rating, g.black_result, g.pgn
		FROM archive_games ag JOIN games g ON g.url = ag.game_url
		WHERE ag.username = ? AND ag.year = ? AND ag.month = ?
		ORDER BY g.end_time`, username, year, month)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var g chesscom.Game
		var pgn sql.NullString
		if err := rows.Scan(&g.URL, &g.EndTime, &g.TimeClass, &g.TimeControl, &g.Rated, &g.Rules, &g.ECO,
			&g.White.Username, &g.White.Rating, &g.White.Result,
			&g.Black.Username, &g.Black.Rating, &g.Black.Result, &pgn); err != nil {
			return nil, err
		}
		g.PGN = pgn.String
		m.Games = append(m.Games, g)
	}
	return &m, rows.Err()
}

func (s *MySQL) PutMonth(ctx context.Context, m Month) (err error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			tx.Rollback()
		}
	}()
	if err = s.ensurePlayer(ctx, tx, m.Username); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx,
		`INSERT INTO archive_months (username, year, month, etag, last_modified, fetched_at) VALUES (?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE etag = VALUES(etag), last_modified = VALUES(last_modified), fetched_at = VALUES(fetched_at)`,
		m.Username, m.Year, m.Month, m.ETag, m.LastModified, m.FetchedAt.UTC()); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx,
		`DELETE FROM archive_games WHERE username = ? AND year = ? AND month = ?`, m.Username, m.Year, m.Month); err != nil {
		return err
	}
	for _, g := range m.Games {
		if _, err = tx.ExecContext(ctx, `
			INSERT INTO games (url, end_time, time_class, time_control, rated, rules, eco_url,
			                   white_username, white_rating, white_result, black_username, black_rating, black_result, pgn)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE end_time = VALUES(end_time), white_rating = VALUES(white_rating),
			  black_rating = VALUES(black_rating), white_result = VALUES(white_result),
			  black_result = VALUES(black_result), pgn = VALUES(pgn)`,
			g.URL, g.EndTime, g.TimeClass, g.TimeControl, g.Rated, g.Rules, g.ECO,
			g.White.Username, g.White.Rating, g.White.Result, g.Black.Username, g.Black.Rating, g.Black.Result,
			nullIfEmpty(g.PGN)); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx,
			`INSERT IGNORE INTO archive_games (username, year, month, game_url) VALUES (?, ?, ?, ?)`,
			m.Username, m.Year, m.Month, g.URL); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (s *MySQL) TouchMonth(ctx context.Context, username string, year, month int, at time.Time) error {
	res, err := s.DB.ExecContext(ctx,
		`UPDATE archive_months SET fetched_at = ? WHERE username = ? AND year = ? AND month = ?`,
		at.UTC(), username, year, month)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *MySQL) CreateReport(ctx context.Context, r Report) error {
	_, err := s.DB.ExecContext(ctx,
		`INSERT INTO reports (id, username, data, created_at) VALUES (?, ?, ?, ?)`,
		r.ID, r.Username, string(r.Data), r.CreatedAt.UTC())
	return err
}

func (s *MySQL) GetReport(ctx context.Context, id string) (*Report, error) {
	r := Report{ID: id}
	var data string
	err := s.DB.QueryRowContext(ctx,
		`SELECT username, data, created_at FROM reports WHERE id = ?`, id).Scan(&r.Username, &data, &r.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	r.Data = []byte(data)
	return &r, nil
}
