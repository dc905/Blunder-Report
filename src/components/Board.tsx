import { Chess, type Square } from 'chess.js';
import { useMemo, useState } from 'react';
import type { Color } from '../lib/types';

// A small click-to-move chessboard: click one of your pieces, then a highlighted square.

const GLYPHS: { [piece: string]: string } = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const TEXT_STYLE = '︎'; // ask for the plain glyph, not an emoji
const FILES = 'abcdefgh';

interface Props {
  fen: string;
  orientation: Color;
  disabled?: boolean;
  /** Squares to highlight, e.g. the solution after a wrong answer. */
  highlight?: string[];
  onMove: (uci: string) => void;
}

export function Board({ fen, orientation, disabled, highlight = [], onMove }: Props) {
  const chess = useMemo(() => new Chess(fen), [fen]);
  const [selected, setSelected] = useState<Square | null>(null);
  const targets = useMemo(
    () => (selected ? new Set(chess.moves({ square: selected, verbose: true }).map((m) => m.to)) : new Set<string>()),
    [chess, selected],
  );

  const ranks = orientation === 'white' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const files = orientation === 'white' ? [...FILES] : [...FILES].reverse();

  function click(square: Square) {
    if (disabled) return;
    const piece = chess.get(square);
    if (selected && targets.has(square)) {
      const move = chess.moves({ square: selected, verbose: true }).find((m) => m.to === square)!;
      setSelected(null);
      onMove(selected + square + (move.promotion ? 'q' : '')); // promote to a queen
      return;
    }
    setSelected(piece && piece.color === chess.turn() ? square : null);
  }

  return (
    <div className="board" role="grid" aria-label="Chessboard">
      {ranks.map((rank) =>
        files.map((file, fi) => {
          const square = `${file}${rank}` as Square;
          const piece = chess.get(square);
          const dark = (FILES.indexOf(file) + rank) % 2 === 1; // a1 is dark
          const classes = [
            'sq',
            dark ? 'dark' : 'light',
            selected === square && 'selected',
            targets.has(square) && (piece ? 'capture' : 'target'),
            highlight.includes(square) && 'hint',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={square}
              className={classes}
              onClick={() => click(square)}
              aria-label={piece ? `${square} ${piece.color === 'w' ? 'white' : 'black'} ${piece.type}` : square}
              data-square={square}
            >
              {piece && <span className={`piece ${piece.color === 'w' ? 'white' : 'black'}`}>{GLYPHS[piece.type] + TEXT_STYLE}</span>}
              {fi === 0 && <span className="coord rank">{rank}</span>}
              {rank === ranks[7] && <span className="coord file">{file}</span>}
            </button>
          );
        }),
      )}
    </div>
  );
}
