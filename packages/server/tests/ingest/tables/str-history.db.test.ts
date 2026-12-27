import type { StrDay } from "@airway/derived/str";
import { buildStrFile } from "@airway/synthetic/files";
import { generateSyntheticNights } from "@airway/synthetic/model";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { test, withClient } from "@airway/testing/postgres";
import { expect } from "vitest";
import { readStr, splitStr } from "../../../src/ingest/files/str.ts";
import { StrHistory } from "../../../src/ingest/tables/str-history.ts";

const { nights, zone } = generateSyntheticNights({
  seed: 3,
  nights: 4,
  cases: [EdgeCaseName.UnusedDays],
});
const whole = buildStrFile(nights, zone);
const history = new StrHistory();

/** Saves each file in order into empty `card` tables, and returns every saved day. */
const saveAll = async (databaseUrl: string, files: readonly Uint8Array[]): Promise<StrDay[]> =>
  await withClient(databaseUrl, async (client) => {
    await client.query("drop schema if exists card cascade");

    for (const bytes of files) {
      await history.save(client, bytes, readStr(bytes));
    }

    return await history.read(client);
  });

/**
 * Returns `bytes` with the first signal's transducer text changed. The changed text produces a
 * different layout ID, and the decoded values stay the same.
 */
function withOtherLayout(bytes: Uint8Array): Uint8Array {
  const changed = bytes.slice();
  const signals = Number(new TextDecoder().decode(bytes.subarray(252, 256)));

  changed.set(new TextEncoder().encode("other"), 256 + 16 * signals);

  return changed;
}

/** Returns `bytes` with `serial` as the machine's serial in the header's recording field. */
function withSerial(bytes: Uint8Array, serial: string): Uint8Array {
  const changed = bytes.slice();

  changed.set(new TextEncoder().encode(`X X X X SRN=${serial}`.padEnd(80)), 88);

  return changed;
}

/** Returns `bytes` with every value in the first record set to -1, as on an unused day. */
function withFirstDayUnused(bytes: Uint8Array): Uint8Array {
  const { header, records } = splitStr(bytes);
  const [first, ...rest] = records;

  return Buffer.concat([header, Buffer.alloc(first?.length ?? 0, 0xff), ...rest]);
}

test("returns the days that readStr returns, used and unused", async ({ databaseUrl }) => {
  expect(await saveAll(databaseUrl, [whole, whole])).toEqual(readStr(whole).days);
});

test("keeps the days from before a restart, and decodes each day with its own layout", async ({
  databaseUrl,
}) => {
  const restarted = withOtherLayout(buildStrFile(nights.slice(2), zone));

  expect(await saveAll(databaseUrl, [whole, restarted])).toEqual(readStr(whole).days);
});

test("replaces a used day's record with a newer used record, and keeps the used record when the newer one is unused", async ({
  databaseUrl,
}) => {
  const other = generateSyntheticNights({ seed: 5, nights: 4, cases: [] });
  const newer = buildStrFile(other.nights, other.zone);
  const [oldDay] = readStr(whole).days;
  const [newDay] = readStr(newer).days;

  expect(newDay?.day).toEqual(oldDay?.day);
  expect(newDay).not.toEqual(oldDay);
  expect((await saveAll(databaseUrl, [whole, newer]))[0]).toEqual(newDay);
  expect((await saveAll(databaseUrl, [whole, withFirstDayUnused(whole)]))[0]).toEqual(oldDay);
  expect((await saveAll(databaseUrl, [withFirstDayUnused(whole), whole]))[0]).toEqual(oldDay);
});

test("saves both machines' records for a day, and returns the record with more usage", async ({
  databaseUrl,
}) => {
  const other = generateSyntheticNights({ seed: 5, nights: 4, cases: [] });
  const second = withSerial(buildStrFile(other.nights, other.zone), "SECOND");
  const [a, b] = [readStr(whole).days[0], readStr(second).days[0]];

  if (a?.used !== true || b?.used !== true) {
    throw new Error("expected both files to start with a used day");
  }

  const [usageA, usageB] = [a.signals["usage"] ?? 0, b.signals["usage"] ?? 0];

  expect(b.day).toEqual(a.day);
  expect(usageA).not.toBe(usageB);

  const longest = usageA > usageB ? a : b;

  expect((await saveAll(databaseUrl, [whole, second]))[0]).toEqual(longest);
  expect((await saveAll(databaseUrl, [second, whole]))[0]).toEqual(longest);
});

test("returns a machine's used day when another machine's record for the day is unused", async ({
  databaseUrl,
}) => {
  const second = withSerial(withFirstDayUnused(whole), "SECOND");

  expect((await saveAll(databaseUrl, [whole, second]))[0]).toEqual(readStr(whole).days[0]);
});

test("keeps an intact used day when the newer record's Crc16 doesn't match", async ({
  databaseUrl,
}) => {
  const corrupt = whole.slice();
  const { header, records } = splitStr(whole);
  // The first record's last sample is its Crc16.
  const crc = header.length + (records[0]?.length ?? 0) - 1;
  corrupt[crc] = (corrupt[crc] ?? 0) ^ 0x01;
  const str = readStr(corrupt);

  expect(str.badRecords).toEqual([0]);
  await withClient(databaseUrl, async (client) => {
    const readFirst = async (): Promise<unknown> =>
      (await client.query("select record from card.str_days order by day limit 1")).rows;

    await client.query("drop schema if exists card cascade");
    await history.save(client, whole, readStr(whole));
    const before = await readFirst();
    await history.save(client, corrupt, str);

    expect(await readFirst()).toEqual(before);
  });
});
