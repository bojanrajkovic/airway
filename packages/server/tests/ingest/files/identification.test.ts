import { describe, expect, it } from "vitest";
import { FileChecksum } from "@airway/contract/derived/values";
import { DEVICE } from "@airway/synthetic/files";
import { CpapFolder } from "../../../src/cpap-folder.ts";
import { Identification, parseIdentification } from "../../../src/ingest/files/identification.ts";
import { syntheticFolder, writeFolder } from "../../support/cpap-folder.ts";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("parseIdentification", () => {
  it("reads the serial and model from CRLF lines and ignores other keys", () => {
    const text = "#IMF 0001\r\n#SRN 12345678901\r\n#SID SX000-0000\r\n#PNA AirSense_10_AutoSet\r\n";

    expect(parseIdentification(bytes(text))).toEqual({
      serial: "12345678901",
      model: "AirSense_10_AutoSet",
    });
  });

  it("throws an error with #SRN in its message when the #SRN line is missing", () => {
    expect(() => parseIdentification(bytes("#PNA AirSense_10_AutoSet\n"))).toThrow(
      "Identification.tgt has no #SRN line",
    );
  });
});

describe("Identification.read", () => {
  it("checks Identification.tgt against Identification.crc", async () => {
    const root = await writeFolder(syntheticFolder(1));

    expect(await new Identification(new CpapFolder(root)).read()).toEqual({
      device: { serial: DEVICE.serial, model: DEVICE.model },
      check: FileChecksum.Match,
    });
  });

  it("returns unchecked when Identification.crc is missing", async () => {
    const files = syntheticFolder(1).filter(({ path }) => path !== "Identification.crc");
    const root = await writeFolder(files);

    expect((await new Identification(new CpapFolder(root)).read()).check).toBe(
      FileChecksum.Unchecked,
    );
  });
});
