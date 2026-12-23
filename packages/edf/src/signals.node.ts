// Node resolves `@airway/edf/signals` to this file, and a browser bundle resolves it to
// signals.ts. This file decodes samples with simdkit, a native addon that a browser can't load.
// Both files return the same samples, bit for bit.
import { plan } from "simdkit/plan";
import { createSignalReader } from "./layout.ts";

export * from "./signals.ts";

// The steps run in the order of the arithmetic in signals.ts, so each sample rounds the same way.
const DECODE = plan()
  .loadRuns("i16", { every: "stride", at: "offset", count: "perRecord" })
  .between("digitalMin", "digitalMax")
  .as("inRange")
  .cast("f64")
  .sub("digitalMin")
  .mul("scale")
  .add("physicalMin")
  .select("inRange", Number.NaN)
  .store();

export const { readSignals, readRecords } = createSignalReader((bytes, layout) =>
  // The plan compares int16 samples with int16 bounds, so it can't take a bound outside int16.
  // When the whole digital range is outside int16, every sample is out of range.
  layout.digitalMin > 32_767 || layout.digitalMax < -32_768
    ? new Float64Array(Math.floor(bytes.length / layout.stride) * layout.perRecord).fill(Number.NaN)
    : DECODE.run(bytes, layout),
);
