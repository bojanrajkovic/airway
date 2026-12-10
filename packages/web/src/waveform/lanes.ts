import { WaveformSignal, type WaveformPiece } from "@airway/contract/api/waveform";

/**
 * Describes one signal's lane in the waveform viewer.
 *
 * - `name` is the signal's name in the lane's label and the tooltip.
 * - `rate` is how often the machine records the signal, such as `25 Hz`.
 * - `decimals` is how many decimal places the tooltip shows for a value.
 * - `min` and `max` are the range of the lane's y axis when every value is between them.
 * - `step` and `symmetric` set how `laneRange` widens that range for a value outside it.
 * - `weight` is the lane's height relative to the other lanes.
 */
export type Lane = {
  signal: WaveformSignal;
  name: string;
  rate: string;
  decimals: number;
  min: number;
  max: number;
  step: number;
  symmetric: boolean;
  weight: number;
};

/** Lists the viewer's lanes from top to bottom. */
export const LANES: readonly Lane[] = [
  {
    signal: WaveformSignal.Flow,
    name: "Flow",
    rate: "25 Hz",
    decimals: 0,
    min: -60,
    max: 60,
    step: 20,
    symmetric: true,
    weight: 2,
  },
  {
    signal: WaveformSignal.Pressure,
    name: "Pressure",
    rate: "25 Hz",
    decimals: 1,
    min: 4,
    max: 20,
    step: 4,
    symmetric: false,
    weight: 1,
  },
  {
    signal: WaveformSignal.Leak,
    name: "Leak",
    rate: "every 2 s",
    decimals: 0,
    min: 0,
    max: 40,
    step: 20,
    symmetric: false,
    weight: 1,
  },
  {
    signal: WaveformSignal.FlowLimitation,
    name: "Flow limitation",
    rate: "every 2 s",
    decimals: 2,
    min: 0,
    max: 1,
    step: 0.5,
    symmetric: false,
    weight: 1,
  },
];

/**
 * Returns the lane's label, such as `Flow · L/min · 25 Hz`. When `unit` is empty, the label has
 * only the name and the rate.
 */
export function laneLabel({ name, rate }: Lane, unit: string): string {
  return [name, unit, rate].filter((part) => part !== "").join(" · ");
}

/** Resolves to the lowest and highest values on a lane's y axis. */
export type LaneRange = { min: number; max: number };

/**
 * Returns the range of the lane's y axis for a signal's `pieces`. The range is the lane's `min`
 * to `max` when every value is between them. Otherwise the low side moves down to the multiple of
 * the lane's `step` at or below the lowest value, and the high side moves up to the multiple at or
 * above the highest value. A symmetric lane then puts both sides at the same distance from zero,
 * the larger of the two.
 */
export function laneRange(lane: Lane, pieces: readonly WaveformPiece[]): LaneRange {
  let lowest = lane.min;
  let highest = lane.max;

  for (const piece of pieces) {
    for (const value of piece.kind === "samples" ? piece.values : piece.min) {
      lowest = Math.min(lowest, value);
    }

    for (const value of piece.kind === "samples" ? piece.values : piece.max) {
      highest = Math.max(highest, value);
    }
  }

  const min = Math.floor(lowest / lane.step) * lane.step;
  const max = Math.ceil(highest / lane.step) * lane.step;
  const reach = Math.max(-min, max);

  return lane.symmetric ? { min: -reach, max: reach } : { min, max };
}
