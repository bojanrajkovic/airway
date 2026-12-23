import { FileKind } from "@airway/contract/derived/values";
import type { CpapFile } from "@airway/synthetic/cpap-data";
import { generateSyntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { readRecording, type WaveformFileKind } from "../../src/waveform/recordings.ts";
import { buildSignalRuns, type SignalRun } from "../../src/waveform/window.ts";

/** The zone of the synthetic night's device clock. */
export const ZONE = "America/Chicago";

const { nights } = generateSyntheticNights({
  seed: 31,
  nights: 1,
  start: Temporal.PlainDate.from("2030-01-07"),
  zone: ZONE,
});

const { files, rows } = synthesize(nights, ZONE, {
  patient: Patient.Child,
  arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
});

/** The rows that ingest derives from one synthetic night's CPAP data folder. */
export const ROWS = rows;

/** Pairs a recording file with its kind, as `/recordings` sends it. */
type RecordingFile = CpapFile & { kind: WaveformFileKind };

/** The night's BRP and PLD files that hold a segment's data, in path order. */
export const RECORDING_FILES: RecordingFile[] = ROWS.files
  .toSorted((a, b) => (a.path < b.path ? -1 : 1))
  .flatMap(({ path, kind, segment }) => {
    const bytes = files.find((file) => file.path === path)?.bytes;

    return (kind === FileKind.Brp || kind === FileKind.Pld) &&
      segment !== null &&
      bytes !== undefined
      ? [{ path, kind, bytes }]
      : [];
  });

/** The runs of every signal in `RECORDING_FILES`, as `loadRecordings` returns them. */
export const RUNS: SignalRun[] = RECORDING_FILES.flatMap(({ kind, bytes }) =>
  buildSignalRuns(readRecording(kind, bytes), ZONE),
);

/** Returns the multipart form that `/recordings` sends for `files`. */
export function recordingsForm(files: readonly RecordingFile[]): FormData {
  const form = new FormData();

  for (const { path, kind, bytes } of files) {
    form.append(kind, new Blob([bytes.slice()]), path.split("/").at(-1) ?? path);
  }

  return form;
}
