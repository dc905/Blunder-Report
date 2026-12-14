import { validateInput, type Rate, type SummaryInput } from '../../worker/src/input';
import type { BlunderSummary } from './analysis';
import { lossBreakdown, openingStats, record, tiltReport } from './stats';
import type { Game, Score } from './types';

const DATE = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });

/** "Sep 8 – Nov 30" for a list of games sorted oldest first. */
export function periodLabel(games: Game[]): string {
  if (!games.length) return '–';
  return `${DATE.format(new Date(games[0].endTime * 1000))} – ${DATE.format(new Date(games[games.length - 1].endTime * 1000))}`;
}

const rate = (s: Score): Rate => ({ games: s.games, winRate: round(s.winRate) });
const round = (x: number) => Math.round(x * 1000) / 1000;

/**
 * The stats sent to the AI worker: computed numbers only, no username or game links.
 * Returns null if there isn't enough to summarize or the shape wouldn't pass the worker's checks.
 */
export function buildSummaryInput(games: Game[], timeClass: string, engine?: BlunderSummary | null): SummaryInput | null {
  if (games.length === 0) return null;
  const overall = record(games);
  const tilt = tiltReport(games);
  const openings = (color: 'white' | 'black') =>
    openingStats(games, color, 5)
      .slice(0, 5)
      .map((o) => ({ name: o.family, ...rate(o) }));

  const input: SummaryInput = {
    timeClass,
    period: periodLabel(games),
    overall: { games: overall.games, wins: overall.wins, losses: overall.losses, draws: overall.draws, winRate: round(overall.winRate) },
    tilt: {
      afterWin: rate(tilt.afterWin),
      afterLoss: rate(tilt.afterLoss),
      afterTwoPlusLosses: rate(tilt.afterTwoPlusLosses),
      bySessionPosition: tilt.bySessionPosition.map(rate),
    },
    openings: { white: openings('white'), black: openings('black') },
    losses: lossBreakdown(games).byReason.slice(0, 5).map((r) => ({ reason: r.reason, share: round(r.share) })),
  };

  if (engine && engine.games > 0) {
    const phaseRate = (p: 'opening' | 'middlegame' | 'endgame') =>
      engine.movesByPhase[p] ? round(engine.blundersByPhase[p] / engine.movesByPhase[p]) : 0;
    input.engine = {
      games: engine.games,
      blundersPerGame: round(engine.blundersPerGame),
      blunderRateByPhase: { opening: phaseRate('opening'), middlegame: phaseRate('middlegame'), endgame: phaseRate('endgame') },
      blundersLowOnTimeShare: engine.counts.blunder ? round(engine.blundersLowOnTime / engine.counts.blunder) : 0,
    };
    const total = engine.counts.blunder;
    const t = engine.blundersByType;
    if (total > 0 && t) {
      const share = (n: number) => round(n / total);
      input.engine.blunderTypes = {
        hungPiece: share(t['hung-piece']),
        ignoredThreat: share(t['ignored-threat']),
        missedWin: share(t['missed-win']),
        missedMate: share(t['missed-mate']),
        allowedMate: share(t['allowed-mate']),
        other: share(t.other),
      };
    }
  }

  // Drop anything the worker would reject (e.g. an unusual opening name) rather than failing the request.
  input.openings.white = input.openings.white.filter((o) => validateInput({ ...input, openings: { white: [o], black: [] } }) === null);
  input.openings.black = input.openings.black.filter((o) => validateInput({ ...input, openings: { white: [], black: [o] } }) === null);
  return validateInput(input) === null ? input : null;
}
