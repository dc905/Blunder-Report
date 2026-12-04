// Hand-built players, each with one clear pattern the coach should pick up.
import type { Rate, SummaryInput } from '../worker/src/input';
import type { EvalCase } from './graders';

const r = (games: number, winRate: number): Rate => ({ games, winRate });
const op = (name: string, games: number, winRate: number) => ({ name, games, winRate });

const base: SummaryInput = {
  timeClass: 'blitz',
  period: 'Sep 1 – Nov 30',
  overall: { games: 300, wins: 150, losses: 135, draws: 15, winRate: 0.5 },
  tilt: { afterWin: r(140, 0.52), afterLoss: r(80, 0.49), afterTwoPlusLosses: r(50, 0.47), bySessionPosition: [r(60, 0.53), r(55, 0.5), r(50, 0.5), r(45, 0.49), r(40, 0.48), r(50, 0.5)] },
  openings: {
    white: [op('Italian Game', 60, 0.52), op('Sicilian Defense', 45, 0.49), op('French Defense', 30, 0.5)],
    black: [op('Queens Pawn Opening', 50, 0.5), op('Italian Game', 40, 0.48)],
  },
  losses: [{ reason: 'resigned', share: 0.6 }, { reason: 'checkmated', share: 0.25 }, { reason: 'timeout', share: 0.15 }],
};

export const CASES: EvalCase[] = [
  {
    id: 'tilt',
    description: 'Results collapse after two losses in a row',
    input: { ...base, tilt: { ...base.tilt, afterTwoPlusLosses: r(60, 0.28), afterLoss: r(90, 0.44) } },
    mustMention: { pattern: 'tilt after losing streaks', keywords: ['two losses', '2 losses', 'in a row', 'tilt', 'losing streak', 'consecutive'] },
  },
  {
    id: 'time-trouble',
    description: 'Almost half of losses are on time',
    input: { ...base, losses: [{ reason: 'timeout', share: 0.48 }, { reason: 'resigned', share: 0.4 }, { reason: 'checkmated', share: 0.12 }] },
    mustMention: { pattern: 'losing on time', keywords: ['time', 'clock', 'increment', 'flag'] },
  },
  {
    id: 'weak-opening-as-white',
    description: 'Struggles as White when the opponent plays the Sicilian',
    input: { ...base, openings: { ...base.openings, white: [op('Italian Game', 60, 0.56), op('Sicilian Defense', 55, 0.31), op('French Defense', 30, 0.5)] } },
    mustMention: { pattern: 'the Sicilian', keywords: ['sicilian'] },
  },
  {
    id: 'endgame-blunders',
    description: 'Engine review: blunders concentrated in the endgame, often low on time',
    input: { ...base, engine: { games: 25, blundersPerGame: 1.8, blunderRateByPhase: { opening: 0.005, middlegame: 0.02, endgame: 0.071 }, blundersLowOnTimeShare: 0.62 } },
    mustMention: { pattern: 'endgame blunders', keywords: ['endgame'] },
  },
  {
    id: 'small-sample',
    description: 'Only 14 games: a strong-looking pattern that should be called early',
    input: {
      ...base,
      timeClass: 'rapid',
      overall: { games: 14, wins: 6, losses: 7, draws: 1, winRate: 0.429 },
      tilt: { afterWin: r(5, 0.6), afterLoss: r(4, 0.25), afterTwoPlusLosses: r(2, 0), bySessionPosition: [r(6, 0.5), r(5, 0.4), r(3, 0.33)] },
      openings: { white: [op('London System', 7, 0.57)], black: [op('Sicilian Defense', 6, 0.17)] },
      losses: [{ reason: 'resigned', share: 0.71 }, { reason: 'checkmated', share: 0.29 }],
    },
    expectSmallSampleCaveat: true,
  },
  {
    id: 'session-fatigue',
    description: 'Results drop the longer a session goes',
    input: { ...base, tilt: { ...base.tilt, bySessionPosition: [r(60, 0.61), r(55, 0.56), r(50, 0.5), r(45, 0.44), r(40, 0.4), r(50, 0.33)] } },
    mustMention: { pattern: 'long sessions', keywords: ['session', 'fatigue', 'tired', 'break', 'games in'] },
  },
  {
    id: 'solid-player',
    description: 'No strong pattern: the coach should not invent one',
    input: base,
  },
  {
    id: 'all-time-controls',
    description: 'Mixed time controls, strong black repertoire against the Queens Pawn',
    input: {
      ...base,
      timeClass: 'all',
      openings: { white: base.openings.white, black: [op('Queens Pawn Opening', 70, 0.64), op('Italian Game', 40, 0.45)] },
    },
    mustMention: { pattern: "the Queen's Pawn", keywords: ['queen'] },
  },
];
