import { describe, expect, it } from "vitest";
import { CpapFolder, ReadFailed } from "../src/cpap-folder.ts";
import { syntheticFolder, writeFolder } from "./support/cpap-folder.ts";

describe("CpapFolder", () => {
  it("throws ReadFailed with the path and the system error when the file doesn't exist", async () => {
    const reading = new CpapFolder(await writeFolder([])).read("STR.edf");

    await expect(reading).rejects.toBeInstanceOf(ReadFailed);
    await expect(reading).rejects.toMatchObject({
      kind: "read_failed",
      path: "STR.edf",
      message: "can't read STR.edf",
      cause: { code: "ENOENT" },
    });
  });

  it("throws ReadFailed with the path and the system error when the path is a folder", async () => {
    const reading = new CpapFolder(await writeFolder(syntheticFolder(1))).read("DATALOG");

    await expect(reading).rejects.toBeInstanceOf(ReadFailed);
    await expect(reading).rejects.toMatchObject({ path: "DATALOG", cause: { code: "EISDIR" } });
  });
});
