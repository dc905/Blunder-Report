// Command server runs the Blunder Report API.
//
// Configuration (environment variables):
//
//	DATABASE_DSN      MySQL DSN, e.g. user:pass@tcp(host:3306)/blunder?tls=true
//	                  (empty: in-memory store, for local development only)
//	ALLOWED_ORIGINS   comma-separated sites allowed to call the API
//	CHESSCOM_CONTACT  contact email sent in the User-Agent, as Chess.com asks
//	PORT              default 8080
//	TRUST_PROXY       "true" when running behind a hosting proxy that sets X-Forwarded-For
package main

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/go-sql-driver/mysql"

	"github.com/dc905/blunder-report/server/internal/api"
	"github.com/dc905/blunder-report/server/internal/chesscom"
	"github.com/dc905/blunder-report/server/internal/games"
	"github.com/dc905/blunder-report/server/internal/store"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var st store.Store
	var ping func(context.Context) error
	if dsn := os.Getenv("DATABASE_DSN"); dsn != "" {
		db, err := openMySQL(dsn)
		if err != nil {
			return err
		}
		defer db.Close()
		mysqlStore := &store.MySQL{DB: db}
		migrateCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		if err := mysqlStore.Migrate(migrateCtx); err != nil {
			return err
		}
		st, ping = mysqlStore, db.PingContext
		log.Info("using MySQL")
	} else {
		st = store.NewMemory()
		log.Warn("DATABASE_DSN not set: using an in-memory store (data is lost on restart)")
	}

	contact := os.Getenv("CHESSCOM_CONTACT")
	if contact == "" {
		contact = "unknown"
	}
	client := &chesscom.Client{UserAgent: "BlunderReport/1.0 (+https://github.com/dc905/Blunder-Report; contact: " + contact + ")"}

	handler := api.New(api.Config{
		Games:          &games.Service{Store: st, Source: client},
		Store:          st,
		AllowedOrigins: splitList(os.Getenv("ALLOWED_ORIGINS")),
		TrustProxy:     os.Getenv("TRUST_PROXY") == "true",
		Ping:           ping,
		Logger:         log,
	})

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      90 * time.Second, // loading 12 uncached months can take a while
		IdleTimeout:       60 * time.Second,
	}
	errc := make(chan error, 1)
	go func() {
		log.Info("listening", "port", port)
		errc <- srv.ListenAndServe()
	}()
	select {
	case err := <-errc:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		log.Info("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	}
}

// openMySQL forces UTC times and parseTime so DATETIME columns read back as time.Time.
func openMySQL(dsn string) (*sql.DB, error) {
	cfg, err := mysql.ParseDSN(dsn)
	if err != nil {
		return nil, err
	}
	cfg.ParseTime = true
	cfg.Loc = time.UTC
	connector, err := mysql.NewConnector(cfg)
	if err != nil {
		return nil, err
	}
	db := sql.OpenDB(connector)
	db.SetMaxOpenConns(10)
	db.SetConnMaxLifetime(5 * time.Minute)
	return db, nil
}

func splitList(s string) []string {
	var out []string
	for _, part := range strings.Split(s, ",") {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}
