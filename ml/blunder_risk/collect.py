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

    def get(self, url: str) -> dict | None:
        """JSON from the API, or None for 404/410. Retries a few times on 429 and 5xx."""
        for attempt in range(4):
            time.sleep(self.pause)
            req = urllib.request.Request(url, headers={"User-Agent": self.user_agent, "Accept": "application/json"})
            try:
                with self._open(req, timeout=30) as res:
                    return json.loads(res.read())
            except urllib.error.HTTPError as err:
                if err.code in (404, 410):
                    return None
                if err.code == 429 or err.code >= 500:
                    time.sleep(5 * (attempt + 1))
                    continue
                raise
        return None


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
) -> Iterator[dict]:
    """Yields up to `games_per_player` recent games for each of `players` random active players."""
    rng = random.Random(seed)
    pool: list[str] = []
    for country in countries:
        data = client.get(f"{API}/country/{country}/players") or {}
        pool.extend(data.get("players", []))
    rng.shuffle(pool)

    found = 0
    for username in pool:
        if found >= players:
            return
        archives = (client.get(f"{API}/player/{username}/games/archives") or {}).get("archives", [])
        games: list[dict] = []
        for url in reversed(archives[-months:]):
            games += [g for g in (client.get(url) or {}).get("games", []) if usable(g, time_class)]
        if not games:
            continue  # inactive, or doesn't play this time control
        found += 1
        rng.shuffle(games)
        yield from games[:games_per_player]
