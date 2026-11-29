# Blunder Report

Find the patterns behind your losses on Chess.com. Enter a username and Blunder Report pulls your recent games from the public Chess.com API and shows:

- **Tilt check:** how your win rate changes after a win, after a loss and after 2+ losses in a row, and how it drifts as a session gets longer
- **Openings:** win rate for each opening family, as White and as Black
- **How you lose:** resignations vs. checkmates vs. losing on time
- **What stands out:** plain-language takeaways, e.g. *"After 2+ losses in a row your win rate drops from 47% to 25%. Consider ending the session after two losses."*
- **Engine review:** Stockfish checks every move you played in your last 10–50 games and shows how often you blunder in the opening, middlegame and endgame, how many blunders happen when you're low on time, and your costliest moves with the engine's better choice

- **Train on your blunders:** every blunder and mistake becomes a puzzle from the exact position you faced. Solve it on the board; puzzles you get right come back after 1, 3, 7, 21 and 60 days, and ones you miss come back in 10 minutes (spaced repetition). Progress is saved in your browser.

Everything runs in the browser, including Stockfish. No account, no backend, no data stored.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest)
npm run build      # production build in dist/
```

## How it works

| File | What it does |
|---|---|
| `src/lib/chesscom.ts` | Fetches monthly game archives from `api.chess.com/pub`, one request at a time with a retry on rate limits |
| `src/lib/normalize.ts` | Turns raw games into one player's view: color, win/loss/draw, opening family, how the game ended |
| `src/lib/stats.ts` | Pure, unit-tested functions: records, sessions, tilt, openings, loss reasons, insights |
| `src/lib/pgn.ts` | Replays each game's PGN with chess.js and reads the clock time after every move |
| `src/lib/engine.ts` | Runs Stockfish 19 (lite, single-threaded WASM) in a Web Worker and talks to it over UCI |
| `src/lib/puzzles.ts` | Builds puzzles from engine reviews and schedules them with Leitner boxes |
| `src/lib/analysis.ts` | Scores each of your moves by how much it dropped your winning chances, then tags it by phase and time pressure |
| `src/components/` | React UI |

A **session** is a run of games with less than 30 minutes between them. Tilt stats only compare games within the same session.

**Move classification.** Every position is converted to *winning chances* (−1 to +1, the same curve Lichess uses). A move that drops your winning chances by 0.1+ is an inaccuracy, 0.2+ a mistake and 0.3+ a blunder. Opening = first 10 moves; endgame = 6 or fewer pieces besides kings and pawns. You're *low on time* at 10 seconds or less, or under 10% of your starting clock (capped at 30 seconds).

## Roadmap

- [x] **v0.1:** fetch games, tilt check, opening stats, loss reasons, rule-based insights, CI
- [x] **v0.2:** Stockfish (WebAssembly) blunder detection: which phase of the game your mistakes happen in, and whether you were low on time
- [x] **v0.3:** puzzle trainer built from your own blunders, with spaced repetition
- [ ] **v0.4:** AI-written summary of your report (LLM, grounded in the computed stats)
- [x] Deploy to GitHub Pages on every push to `main`

## Notes

Built with React, TypeScript and Vite. Developed with Claude Code as an AI pair programmer; every change is covered by tests in CI.

Stockfish is licensed under the GPL v3. Its engine files are copied from the `stockfish` npm package at build time and served with their license in `stockfish/Copying.txt`.

Uses the public [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api). Not affiliated with Chess.com.
