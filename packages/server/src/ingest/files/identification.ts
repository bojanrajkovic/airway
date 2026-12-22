// Reads the device's serial and model from Identification.tgt.
import { FileChecksum } from "@airway/contract/derived/values";
import type { DeviceRow } from "@airway/derived/rows";
import { companionMatches } from "@airway/edf/checksum";
import { ATTR_AIRWAY_DEVICE_MODEL, ATTR_AIRWAY_FILE_CHECKSUM } from "../../attributes.ts";
import { isNotFound, ReadFailed, type CpapFolder } from "../../cpap-folder.ts";
import { currentSpan, Traced } from "../../telemetry.ts";

/** Pairs the device row with the result of checking Identification.tgt against its `.crc`. */
export type DeviceIdentification = { device: DeviceRow; check: FileChecksum };

/**
 * Parses Identification.tgt's `#KEY value` lines and returns the serial from `#SRN` and the model
 * from `#PNA`. Skips lines that don't start with `#`. Throws an error whose message includes the
 * first missing key.
 */
export function parseIdentification(bytes: Uint8Array): DeviceRow {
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

  if (serial === undefined || model === undefined) {
    throw new Error(`Identification.tgt has no #${serial === undefined ? "SRN" : "PNA"} line`);
  }

  return { serial, model };
}

// Compares Identification.tgt with its .crc. Returns `unchecked` when the .crc is missing.
async function checksumOf(
  folder: Pick<CpapFolder, "read">,
  tgt: Uint8Array,
): Promise<FileChecksum> {
  try {
    return companionMatches(tgt, await folder.read("Identification.crc"))
      ? FileChecksum.Match
      : FileChecksum.Mismatch;
  } catch (error) {
    if (error instanceof ReadFailed && isNotFound(error.cause)) {
      return FileChecksum.Unchecked;
    }

    throw error;
  }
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
  async read(): Promise<DeviceIdentification> {
    const span = currentSpan();
    const tgt = await this.folder.read("Identification.tgt");
    const device = parseIdentification(tgt);
    const check = await checksumOf(this.folder, tgt);

    span.setAttributes({
      [ATTR_AIRWAY_DEVICE_MODEL]: device.model,
      [ATTR_AIRWAY_FILE_CHECKSUM]: check,
    });

    return { device, check };
  }
}
