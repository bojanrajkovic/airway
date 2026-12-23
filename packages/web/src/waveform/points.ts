import type { WaveformPiece } from "./model.ts";

/**
 * Resolves to a point on a lane's line: its time in epoch milliseconds and its value. The line
 * breaks at a point with a null value.
 */
type LanePoint = [x: number, y: number | null];

/** Returns the points of one piece. A bucket's two points are both at the bucket's start. */
function toPiecePoints(piece: WaveformPiece): LanePoint[] {
  const toX = (index: number): number => piece.start.epochMilliseconds + index * piece.step;

  return piece.kind === "samples"
    ? piece.values.map((value, index): LanePoint => [toX(index), value])
    : piece.min.flatMap((lowest, index): LanePoint[] => [
        [toX(index), lowest],
        [toX(index), piece.max[index] ?? lowest],
      ]);
}

/**
 * Returns the points of the line that the chart draws for a signal's `pieces`:
 *
 * - A piece of raw samples has one point per sample.
 * - A piece with a range per bucket has two points per bucket: the lowest value and then the
 *   highest. When a bucket is one pixel wide, the line from the lowest value to the highest covers
 *   every value in the bucket.
 * - Each piece after the first starts with a point whose value is null, so the line breaks at the
 *   gap between two pieces.
 */
export function toLanePoints(pieces: readonly WaveformPiece[]): LanePoint[] {
  return pieces.flatMap((piece, index): LanePoint[] =>
    index === 0
      ? toPiecePoints(piece)
      : [[piece.start.epochMilliseconds, null], ...toPiecePoints(piece)],
  );
}
