// Reads the device's serial and model from Identification.tgt.
import { err, errAsync, ok, okAsync, ResultAsync, type Result } from "neverthrow";
import type { DeviceRow } from "@airway/contract/derived/rows";
import { FileChecksum } from "@airway/contract/derived/values";
import { companionMatches } from "@airway/edf/checksum";
import { ATTR_AIRWAY_DEVICE_MODEL, ATTR_AIRWAY_FILE_CHECKSUM } from "../../attributes.ts";
import { isNotFound, type CpapFolder, type ReadFailed } from "../../cpap-folder.ts";
import { currentSpan, Traced } from "../../telemetry.ts";

/** Reports an Identification.tgt that has no `#SRN` or no `#PNA` line. */
export type IdentificationError = { kind: "missing_key"; key: "SRN" | "PNA" };

/** Reports an Identification.tgt that can't be read or parsed. `path` is the file that failed. */
export type ReadIdentificationError = (IdentificationError & { path: string }) | ReadFailed;

/** Pairs the device row with the result of checking Identification.tgt against its `.crc`. */
export type DeviceIdentification = { device: DeviceRow; check: FileChecksum };

/**
 * Parses Identification.tgt's `#KEY value` lines and returns the serial from `#SRN` and the model
 * from `#PNA`. Skips lines that don't start with `#`. Returns `missing_key` with the first
 * key that's absent.
 */
export function parseIdentification(bytes: Uint8Array): Result<DeviceRow, IdentificationError> {
  const values = new Map(
    new TextDecoder()
      .decode(bytes)
      .split(/\r?\n/v)
      .flatMap((line): [string, string][] => {
        const match = /^#(?<key>\w+) (?<value>.*)$/v.exec(line.trim());

        return match?.groups === undefined
          ? []
          : [[match.groups["key"] ?? "", match.groups["value"] ?? ""]];
      }),
  );
  const serial = values.get("SRN");
  const model = values.get("PNA");

  return serial === undefined || model === undefined
    ? err({ kind: "missing_key", key: serial === undefined ? "SRN" : "PNA" })
    : ok({ serial, model });
}

/**
 * Reads the device row and the checksum result from Identification.tgt and Identification.crc in
 * the CPAP data folder.
 */
export class Identification {
  constructor(private readonly folder: Pick<CpapFolder, "read">) {}

  /**
   * Reads Identification.tgt and Identification.crc, and returns the device row and the checksum
   * result. The checksum is `unchecked` when the `.crc` is missing. The method's span records the
   * model and the checksum.
   */
  @Traced()
  read(): ResultAsync<DeviceIdentification, ReadIdentificationError> {
    const span = currentSpan();

    return this.folder
      .read("Identification.tgt")
      .andThen((tgt) =>
        parseIdentification(tgt)
          .mapErr((error) => ({ ...error, path: "Identification.tgt" }))
          .asyncAndThen((device) =>
            this.folder
              .read("Identification.crc")
              .map((crc): FileChecksum =>
                companionMatches(tgt, crc) ? FileChecksum.Match : FileChecksum.Mismatch,
              )
              .orElse((error) =>
                isNotFound(error.cause) ? okAsync(FileChecksum.Unchecked) : errAsync(error),
              )
              .map((check) => ({ device, check })),
          ),
      )
      .map((identification) => {
        span.setAttributes({
          [ATTR_AIRWAY_DEVICE_MODEL]: identification.device.model,
          [ATTR_AIRWAY_FILE_CHECKSUM]: identification.check,
        });

        return identification;
      });
  }
}
