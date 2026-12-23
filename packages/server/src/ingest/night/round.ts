// Rounds whole arrays with simdkit, a native addon that runs the loop with SIMD instructions.
import { getRoundScale } from "@airway/contract/registry/units";
import { plan } from "simdkit/plan";

// The steps run in the order of the arithmetic in `round`, so each value rounds the same way.
const ROUND = plan().load("f64").mul("scale").round().div("scale").store();

/**
 * Rounds each of `values` and returns the same bits as `round` in
 * `@airway/contract/registry/units`. Writes the result to `out` and returns it. When `out` is
 * omitted, returns a new array. `out` can be `values`, which rounds in place.
 */
export function roundAll(values: Float64Array, decimals: number, out?: Float64Array): Float64Array {
  return ROUND.run(values, { scale: getRoundScale(decimals) }, out);
}
