# Blunder Report

Find the patterns behind your losses on Chess.com. Enter a username and Blunder Report pulls your recent games from the public Chess.com API and shows:

- **Tilt check:** how your win rate changes after a win, after a loss and after 2+ losses in a row, and how it drifts as a session gets longer
- **Openings:** win rate for each opening family, as White and as Black
- **How you lose:** resignations vs. checkmates vs. losing on time
- **What stands out:** plain-language takeaways, e.g. *"After 2+ losses in a row your win rate drops from 47% to 25%. Consider ending the session after two losses."*

Everything runs in the browser. No account, no backend, no data stored.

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
| `src/components/` | React UI |

A **session** is a run of games with less than 30 minutes between them. Tilt stats only compare games within the same session.

## Roadmap

- [x] **v0.1:** fetch games, tilt check, opening stats, loss reasons, rule-based insights, CI
- [ ] **v0.2:** Stockfish (WebAssembly) blunder detection: which phase of the game your mistakes happen in, and whether you were low on time
- [ ] **v0.3:** puzzle trainer built from your own blunders, with spaced repetition
- [ ] **v0.4:** AI-written summary of your report (LLM, grounded in the computed stats)
- [ ] Deploy (GitHub Pages / Vercel) and add a demo link

## Notes

Built with React, TypeScript and Vite. Developed with Claude Code as an AI pair programmer; every change is covered by tests in CI.

Uses the public [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api). Not affiliated with Chess.com.
