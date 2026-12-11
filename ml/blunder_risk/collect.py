"""Collects a sample of recent rated blitz games from the public Chess.com API.

Polite by design: one request at a time, a short pause between requests, a
User-Agent that says who we are, and backing off on HTTP 429. Players are drawn
at random from Chess.com's public country lists so the sample covers all ratings.
Usernames are only used to fetch games; nothing about them is stored.
"""

from __future__ import annotations

import hashlib
import json
import random
import time
import urllib.error
import urllib.request
from collections.abc import Iterator

API = "https://api.chess.com/pub"
USER_AGENT = "BlunderReport-ML/1.0 (+https://github.com/dc905/Blunder-Report)"


class Client:
    def __init__(self, pause: float = 0.3, user_agent: str = USER_AGENT, opener=urllib.request.urlopen):
        self.pause = pause
        self.user_agent = user_agent
        self._open = opener
        self.requests = 0
        self.throttled = 0  # 429 responses
        self.seconds = 0.0  # time spent waiting on the API

    def get(self, url: str) -> dict | None:
        """JSON from the API, or None for 404/410. Retries a few times on 429 and 5xx."""
        for attempt in range(4):
            time.sleep(self.pause)
            req = urllib.request.Request(url, headers={"User-Agent": self.user_agent, "Accept": "application/json"})
            self.requests += 1
            start = time.monotonic()
            try:
                with self._open(req, timeout=30) as res:
                    return json.loads(res.read())
            except urllib.error.HTTPError as err:
                if err.code in (404, 410):
                    return None
                if err.code == 429 or err.code >= 500:
                    self.throttled += err.code == 429
                    time.sleep(5 * (attempt + 1))
                    continue
                raise
            finally:
                self.seconds += time.monotonic() - start
        return None

    def stats(self) -> str:
        return f"{self.requests} requests, {self.throttled} throttled, {self.seconds:.0f}s waiting on the API"


def source_id(game_url: str) -> str:
    return hashlib.sha256(game_url.encode()).hexdigest()[:16]


def usable(game: dict, time_class: str) -> bool:
    """Rated standard games of the right speed, with clocks, that were actually played."""
    if game.get("rules") != "chess" or not game.get("rated") or game.get("time_class") != time_class:
        return False
    if "%clk" not in game.get("pgn", ""):
        return False
    results = {game["white"].get("result"), game["black"].get("result")}
    return not results & {"abandoned", "aborted"}


def sample_games(
    client: Client,
    countries: list[str],
    players: int,
    games_per_player: int,
    time_class: str = "blitz",
    seed: int = 0,
    months: int = 2,
    seeds_from_lists: int = 5,
    log=print,
) -> Iterator[dict]:
    """Yields up to `games_per_player` recent games for each of `players` active players.

    Country lists are mostly dormant accounts, so they only provide the first few
    active players. After that, candidates come from the opponents in games already
    collected: they're active in this time control by definition, and picking them at
    random walks across the whole rating range instead of staying in one place.
    """
    rng = random.Random(seed)
    pool: list[str] = []
    for country in countries:
        data = client.get(f"{API}/country/{country}/players") or {}
        pool.extend(data.get("players", []))
        log(f"  {country}: {len(data.get('players', []))} usernames ({client.stats()})", flush=True)
    rng.shuffle(pool)
    opponents: list[str] = []
    seen: set[str] = set()
    found = checked = 0

    while found < players and (pool or opponents):
        # Draw from opponents once enough active players have come from the lists.
        if opponents and (found >= seeds_from_lists or not pool):
            username = opponents.pop(rng.randrange(len(opponents)))
        else:
            username = pool.pop()
        if username.lower() in seen:
            continue
        seen.add(username.lower())
        checked += 1
        if checked % 25 == 0:
            log(f"  checked {checked} players, {found} active so far ({client.stats()})", flush=True)
        archives = (client.get(f"{API}/player/{username}/games/archives") or {}).get("archives", [])
        games: list[dict] = []
        for url in reversed(archives[-months:]):
            games += [g for g in (client.get(url) or {}).get("games", []) if usable(g, time_class)]
        if not games:
            continue  # inactive, or doesn't play this time control
        found += 1
        rng.shuffle(games)
        picked = games[:games_per_player]
        for g in picked:
            for side in ("white", "black"):
                name = g[side].get("username", "")
                if name and name.lower() not in seen:
                    opponents.append(name)
        if found % 10 == 0:
            log(f"  {found}/{players} players ({checked} checked; {client.stats()})", flush=True)
        yield from picked
