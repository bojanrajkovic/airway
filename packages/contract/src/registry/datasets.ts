import { adjustments } from "./adjustments.ts";
import { breaths } from "./breaths.ts";
import { disconnections } from "./disconnections.ts";
import { events } from "./events.ts";
import { nights } from "./nights.ts";
import { samples } from "./samples.ts";
import { sessions } from "./sessions.ts";

/** A query can read any of these datasets. */
export const DATASETS = [
  nights,
  sessions,
  events,
  disconnections,
  adjustments,
  samples,
  breaths,
] as const;
