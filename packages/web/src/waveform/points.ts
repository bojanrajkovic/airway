import type { WaveformPiece } from "@airway/contract/api/waveform";

/**
 * Resolves to a point on a lane's line: its time in epoch milliseconds and its value. The line
 * breaks at a point with a null value.
 */
export type LanePoint = [x: number, y: number | null];

/** Returns the points of one piece. A bucket's two points are both at the bucket's start. */
function piecePoints(piece: WaveformPiece): LanePoint[] {
  const x = (index: number): number => piece.start.epochMilliseconds + index * piece.step;

  return piece.kind === "samples"
    ? piece.values.map((value, index): LanePoint => [x(index), value])
    : piece.min.flatMap((lowest, index): LanePoint[] => [
        [x(index), lowest],
        [x(index), piece.max[index] ?? lowest],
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
export function lanePoints(pieces: readonly WaveformPiece[]): LanePoint[] {
  return pieces.flatMap((piece, index): LanePoint[] =>
    index === 0
      ? piecePoints(piece)
      : [[piece.start.epochMilliseconds, null], ...piecePoints(piece)],
  );
}
