import type { TimeControl } from './pgn';

// Raw shapes returned by the Chess.com Published-Data API (only the fields we use).
export interface ChessComPlayer {
  username: string;
  rating: number;
  result: string; // "win", "checkmated", "resigned", "timeout", "agreed", ...
}

export interface ChessComGame {
  url: string;
  end_time: number; // unix seconds
  time_class: string; // "bullet" | "blitz" | "rapid" | "daily"
  time_control: string;
  rated: boolean;
  rules: string; // "chess" for standard games
  pgn?: string;
  eco?: string; // e.g. "https://www.chess.com/openings/Sicilian-Defense-Najdorf-Variation"
  white: ChessComPlayer;
  black: ChessComPlayer;
}

// Our normalized view of a game, always from the point of view of one player.
export type Color = 'white' | 'black';
export type Outcome = 'win' | 'loss' | 'draw';

export interface Game {
  id: string;
  endTime: number; // unix seconds
  timeClass: string;
  rated: boolean;
  color: Color;
  outcome: Outcome;
  myRating: number;
  opponentRating: number;
  opening: string; // full name, e.g. "Sicilian Defense Najdorf Variation"
  openingFamily: string; // grouped name, e.g. "Sicilian Defense"
  endReason: string; // how the game ended: "resigned", "timeout", "checkmated", ...
  pgn: string | null;
  timeControl: TimeControl | null; // null for daily games
}

export interface Score {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number; // 0..1, wins / games (0 when no games)
}
