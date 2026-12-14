# Blunder Report

Find the patterns behind your losses on Chess.com. Enter a username and Blunder Report pulls your recent games from the public Chess.com API and shows:

- **Tilt check:** how your win rate changes after a win, after a loss and after 2+ losses in a row, and how it drifts as a session gets longer
- **Openings:** win rate for each opening family, as White and as Black
- **How you lose:** resignations vs. checkmates vs. losing on time
- **What stands out:** plain-language takeaways, e.g. *"After 2+ losses in a row your win rate drops from 47% to 25%. Consider ending the session after two losses."*
- **Engine review:** Stockfish checks every move you played in your last 10–50 games and shows how often you blunder in the opening, middlegame and endgame, how many blunders happen when you're low on time, and your costliest moves with the engine's better choice
- **What kind of blunders:** every blunder is tagged as *hung a piece*, *ignored the opponent's threat*, *missed winning material*, *missed checkmate* or *allowed checkmate*, with a one-sentence reason ("This leaves your knight on e4 undefended: dxe4 takes it for free"). The report leads with your #1 type and the habit that fixes it, and shows whether your blunders per game are going down over time

- **Your progress:** every engine review is saved in your browser, so the next one shows whether you're blundering less (overall and per blunder type), sets *this week's focus* (your most common blunder type and the habit that fixes it) and awards milestones like "No hung pieces in your last 10 games".
- **Train on your blunders:** every blunder and mistake becomes a puzzle from the exact position you faced. Pick a blunder type to train only that weakness (e.g. just your hung pieces); after each puzzle you see why your original move was a blunder. Solve it on the board; puzzles you get right come back after 1, 3, 7, 21 and 60 days, and ones you miss come back in 10 minutes (spaced repetition). Progress is saved in your browser.

- **Share a report:** one click saves a snapshot of your stats and copies a link anyone can open (stats only, never your games).
- **Your coach's take:** an AI coach (Google Gemini, free tier) reads your numbers, including what kind of blunders you make, and writes 3–5 specific things to work on first. Only computed stats are sent, never your username or games.

Everything else runs in the browser, including Stockfish. No account and no data stored on a server.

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
| `src/lib/blunderTypes.ts` | Explains why a move was a blunder from the board alone: hanging pieces, ignored threats, missed wins and mates |
| `src/lib/progress.ts` | Saves a snapshot after each review and compares reviews: weekly focus, per-type changes, milestones |
| `src/lib/analysis.ts` | Scores each of your moves by how much it dropped your winning chances, then tags it by phase and time pressure |
| `src/lib/summaryInput.ts` | Builds the stats sent to the AI coach (numbers and opening names only) |
| `server/` | Go API with MySQL: caches every player's Chess.com archives and stores shared reports |
| `worker/` | Cloudflare Worker that holds the Gemini API key, validates input, rate-limits and calls Gemini |
| `ml/` | Python pipeline: collect games, label blunders with Stockfish, train and export the risk model |
| `evals/` | Test cases, graders and runner for the AI coach |
| `src/components/` | React UI |

A **session** is a run of games with less than 30 minutes between them. Tilt stats only compare games within the same session.

**Move classification.** Every position is converted to *winning chances* (−1 to +1, the same curve Lichess uses). A move that drops your winning chances by 0.1+ is an inaccuracy, 0.2+ a mistake and 0.3+ a blunder. Opening = first 10 moves; endgame = 6 or fewer pieces besides kings and pawns. You're *low on time* at 10 seconds or less, or under 10% of your starting clock (capped at 30 seconds).

## Roadmap

- [x] **v0.1:** fetch games, tilt check, opening stats, loss reasons, rule-based insights, CI
- [x] **v0.2:** Stockfish (WebAssembly) blunder detection: which phase of the game your mistakes happen in, and whether you were low on time
- [x] **v0.3:** puzzle trainer built from your own blunders, with spaced repetition
- [x] **v0.4:** AI-written summary of your report (LLM, grounded in the computed stats)
- [x] **v0.5:** blunder types with plain-language reasons, progress over time, weekly focus, puzzles by blunder type
- [x] Deploy to GitHub Pages on every push to `main`

## Go API and MySQL (`server/`)

A small Go service sits between the app and Chess.com:

```
browser ──► Go API ──► MySQL (cache) ──► Chess.com API (only on a cache miss)
```

- **Caching that respects Chess.com's API.** A finished month never changes, so it's downloaded once and served from MySQL forever. The current month is re-checked after 10 minutes with a conditional request (`If-None-Match`), so an unchanged archive costs one `304`. Requests go out one at a time with a User-Agent that includes contact details, as Chess.com asks.
- **Relational schema** (`server/internal/store/schema.sql`): each game is stored once and linked to both players' monthly archives, with indexes for per-player queries.
- **Shareable reports:** `POST /api/reports` saves a stats snapshot behind a random 10-character ID; `GET /api/reports/{id}` serves it with long-lived caching.
- **Safeguards:** an origin allow-list, per-visitor rate limits, strict input validation, request size limits and timeouts.
- **Tests:** unit tests for every package, the store tested against both an in-memory fake and a real MySQL 8.4 in CI, plus a smoke test that boots the server against MySQL.

| Endpoint | |
|---|---|
| `GET /api/players/{username}/games?months=1..12` | Games from the last N monthly archives (`X-Cache` header says how many months came from cache) |
| `POST /api/reports` | Save `{ username, data }`, returns `{ id }` |
| `GET /api/reports/{id}` | A shared report |
| `GET /healthz` | Liveness and database check |

The app works without the API too: if `API_URL` isn't set, or the server is down or still waking up, it loads games from Chess.com directly.

**Run locally:** `cd server && go run ./cmd/server` (in-memory store), or set `DATABASE_DSN` to a MySQL database. Tests: `go test ./...`, and `MYSQL_TEST_DSN=... go test -tags integration ./internal/store/...` for MySQL.

**Deploy for free:**
1. **Database:** create a free cluster on TiDB Cloud Starter (MySQL-compatible, no credit card). Copy its connection string in Go format and keep `tls=true`.
2. **Server:** on Render, choose **New → Blueprint** and pick this repo; it reads `render.yaml`. Enter `DATABASE_DSN` and `CHESSCOM_CONTACT` when asked. The free plan sleeps after 15 idle minutes; the app wakes it when the page opens.
3. **Connect the app:** add the repository variable `API_URL` with the Render URL (e.g. `https://blunder-report-api.onrender.com`), then re-run **Deploy to GitHub Pages**.

## AI coach setup

The AI summary runs through a small Cloudflare Worker (`worker/`) that calls **Google Gemini on its free tier**: no credit card or billing account. The worker keeps the API key so it never reaches the browser. Past the free quota, Gemini just refuses requests until it resets (daily at midnight Pacific time), so it can't cost money. On the free tier Google may use requests to improve its products; only computed stats are ever sent. The panel stays hidden until it's configured.

1. **Repository secrets** (Settings → Secrets and variables → Actions → *Secrets*):
   - `GEMINI_API_KEY`: free at aistudio.google.com → *Get API key*
   - `CLOUDFLARE_API_TOKEN`: Cloudflare → My Profile → API Tokens → *Edit Cloudflare Workers* template
   - `CLOUDFLARE_ACCOUNT_ID`: shown on the Cloudflare dashboard (Workers & Pages → Overview)
2. Run **Actions → Deploy AI worker → Run workflow**. The log shows the worker's URL, e.g. `https://blunder-report-ai.<you>.workers.dev`.
3. **Repository variable** (same page → *Variables*): `SUMMARY_API_URL` = that URL.
4. Run **Actions → Deploy to GitHub Pages → Run workflow** so the site picks it up.

Safeguards: only stats pass a strict schema check, requests are only accepted from this site, there's a limit of 5 per minute per visitor and 30 per minute overall, and replies are capped at 1,024 tokens. To switch Gemini models, change `MODEL` in `worker/wrangler.toml`.

## Blunder-risk model (`ml/`)

*When* are you most likely to blunder? A machine-learning model trained on real Chess.com games answers that, and the site runs it on your own moves without needing the engine.

**Data.** `ml/blunder_risk/collect.py` samples active players from Chess.com's public country lists and then from their recent opponents (always active, spread across ratings). It fetches their recent rated blitz games one request at a time, with a User-Agent that identifies the project. Stockfish labels every move: a **blunder** is a drop of 0.3+ in winning chances, the same definition as the site's engine review. Only anonymous features and labels are stored (SQLite), never usernames, and only the trained model leaves the pipeline.

**Features** (from the PGN alone, so the browser can compute them): share of the clock left, a low-on-time flag, time spent on the move, game phase, pieces and material balance, number of legal moves and captures, check, move number, rating gap and time control.

**Training.** Logistic regression vs. gradient boosting vs. a baseline, scored with 5-fold cross-validation **grouped by game** so moves from one game never land in both training and test folds. Metrics: ROC AUC, average precision, Brier score, log loss, plus a calibration table. Logistic regression ships to the browser because its prediction is a dot product and each coefficient has a plain meaning (odds ratios).

**Results** (69,296 moves from 1,101 rated blitz games, December 2026; 9.3% of moves were blunders):

| Model | ROC AUC | Avg precision | Brier |
|---|---|---|---|
| Baseline (average rate) | 0.48 | 0.089 | 0.0843 |
| Logistic regression *(ships to the browser)* | 0.66 | 0.154 | 0.0822 |
| Gradient boosting | 0.75 | 0.200 | 0.0788 |

What raises blunder risk most (odds per standard deviation, everything else equal): **more pieces on the board ×1.41, more possible captures ×1.23, more legal moves ×1.23, a longer think on the move ×1.17**. In other words, blunders come from complex positions. In the raw data, being low on time in the middlegame pushes the blunder rate from 10.7% to 15.8%. Both models' predicted risk tracks the observed rate across risk deciles (calibration).

Gradient boosting is clearly stronger; logistic regression ships anyway because it runs as a dot product and its coefficients can be explained to a player. Exporting the boosted trees is the next step. Limits: one sample of mostly 200–1100-rated players, one time control (blitz), and "low on time in the middlegame" covers only 0.4% of moves, so its per-standard-deviation odds ratio understates it.

**Python ↔ TypeScript parity.** `src/lib/riskFeatures.ts` reimplements the features; a fixture written by the Python code checks that both produce the same value for every feature of every move. Another test checks the browser formula matches scikit-learn's predictions exactly.

**Run it:** `cd ml && pip install -r requirements.txt && python -m pytest`, or **Actions → Blunder-risk model → Run workflow** to collect, label, train and get `model.json` plus a report.

## Evaluating the AI coach

The coach is tested like any other feature. `evals/` holds eight hand-built players, each with one clear pattern (tilt after losing streaks, losing on time, struggling against one opening, endgame blunders, long sessions, a small sample, and a solid player with no pattern to invent). Deterministic graders check every reply for:

- **Grounding:** every number must come from the player's stats; an invented "73% of endgames" fails
- **Format:** 3–5 plain-text bullets under 140 words
- **Opening perspective:** "as White against the Sicilian", never "your Sicilian" when the opponent chose it
- **Coverage:** the case's key pattern is mentioned, with a caveat when the sample is small

Run it with `GEMINI_API_KEY=... npm run evals`, or from **Actions → AI coach evals**. The report lists the pass rate for each check and every failing reply, so a prompt or model change can be compared with numbers. The graders have their own unit tests.

## Notes

Built with React, TypeScript and Vite. Developed with Claude Code as an AI pair programmer; every change is covered by tests in CI.

Stockfish is licensed under the GPL v3. Its engine files are copied from the `stockfish` npm package at build time and served with their license in `stockfish/Copying.txt`.

Uses the public [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api). Not affiliated with Chess.com.
