// Shared test data.

/** A real-format Chess.com PGN (with clock comments) ending in checkmate. */
export const SCHOLARS_MATE = `[Event "Live Chess"]
[Site "Chess.com"]
[White "Diego"]
[Black "opponent"]
[Result "1-0"]
[TimeControl "300+2"]

1. e4 {[%clk 0:04:59.9]} 1... e5 {[%clk 0:04:58.1]} 2. Qh5 {[%clk 0:04:57]} 2... Nc6 {[%clk 0:04:50]}
3. Bc4 {[%clk 0:04:55]} 3... Nf6 {[%clk 0:04:40]} 4. Qxf7# {[%clk 0:04:54]} 1-0`;
