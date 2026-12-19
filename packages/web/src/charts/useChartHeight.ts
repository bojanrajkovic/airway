import { useMediaQuery } from "../lib/useMediaQuery.ts";

/**
 * Returns the height in pixels of one chart row: 160, or 128 when the page is narrower than
 * 640 px. Trend tiles, explorer charts, and waveform lanes use it, so chart rows are the same
 * height on every page.
 */
export function useChartHeight(): number {
  return useMediaQuery("(width >= 640px)") ? 160 : 128;
}
