-- Blunder Report schema (MySQL 8). Applied at startup; every statement is idempotent.

-- A Chess.com player we've looked up, and their cached list of monthly archives.
CREATE TABLE IF NOT EXISTS players (
  username            VARCHAR(50)  NOT NULL PRIMARY KEY, -- lowercase, as Chess.com treats usernames case-insensitively
  archives_json       TEXT         NULL,                 -- JSON list of "YYYY/MM" months, oldest first
  archives_fetched_at DATETIME(3)  NULL,
  created_at          DATETIME(3)  NOT NULL
);

-- One row per game. A game is shared by both players, so it's stored once.
CREATE TABLE IF NOT EXISTS games (
  url            VARCHAR(255) NOT NULL PRIMARY KEY,
  end_time       BIGINT       NOT NULL,
  time_class     VARCHAR(16)  NOT NULL,
  time_control   VARCHAR(32)  NOT NULL,
  rated          BOOLEAN      NOT NULL,
  rules          VARCHAR(32)  NOT NULL,
  eco_url        VARCHAR(255) NOT NULL DEFAULT '',
  white_username VARCHAR(50)  NOT NULL,
  white_rating   INT          NOT NULL,
  white_result   VARCHAR(32)  NOT NULL,
  black_username VARCHAR(50)  NOT NULL,
  black_rating   INT          NOT NULL,
  black_result   VARCHAR(32)  NOT NULL,
  pgn            MEDIUMTEXT   NULL,
  INDEX idx_games_white (white_username, end_time),
  INDEX idx_games_black (black_username, end_time)
);

-- A cached monthly archive for one player, with what we need for conditional requests.
CREATE TABLE IF NOT EXISTS archive_months (
  username      VARCHAR(50)  NOT NULL,
  year          SMALLINT     NOT NULL,
  month         TINYINT      NOT NULL,
  etag          VARCHAR(255) NOT NULL DEFAULT '',
  last_modified VARCHAR(64)  NOT NULL DEFAULT '',
  fetched_at    DATETIME(3)  NOT NULL,
  PRIMARY KEY (username, year, month),
  FOREIGN KEY (username) REFERENCES players (username) ON DELETE CASCADE
);

-- Which games make up each cached archive (exactly what Chess.com returned for that month).
CREATE TABLE IF NOT EXISTS archive_games (
  username VARCHAR(50)  NOT NULL,
  year     SMALLINT     NOT NULL,
  month    TINYINT      NOT NULL,
  game_url VARCHAR(255) NOT NULL,
  PRIMARY KEY (username, year, month, game_url),
  FOREIGN KEY (username, year, month) REFERENCES archive_months (username, year, month) ON DELETE CASCADE,
  FOREIGN KEY (game_url) REFERENCES games (url) ON DELETE CASCADE
);

-- Shareable snapshots of a report. `data` is the computed stats, never raw games.
CREATE TABLE IF NOT EXISTS reports (
  id         CHAR(10)    NOT NULL PRIMARY KEY,
  username   VARCHAR(50) NOT NULL,
  data       JSON        NOT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_reports_username (username, created_at)
);
