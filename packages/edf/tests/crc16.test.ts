import { describe, expect, it } from "vitest";
import { computeCrc16 } from "../src/crc16.ts";

// Computes CRC-16/CCITT-FALSE one bit at a time, straight from its definition.
function bitwise(bytes: Uint8Array): number {
  let crc = 0xff_ff;

  for (const byte of bytes) {
    crc ^= byte << 8;

    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x80_00) === 0 ? (crc << 1) & 0xff_ff : ((crc << 1) ^ 0x10_21) & 0xff_ff;
    }
  }

  return crc;
}

describe("computeCrc16", () => {
  it("returns CRC-16/CCITT-FALSE's standard check value for 123456789", () => {
    expect(computeCrc16(new TextEncoder().encode("123456789"))).toBe(0x29_b1);
  });

  it("returns 0xFFFF, the initial value, for an empty array", () => {
    expect(computeCrc16(new Uint8Array(0))).toBe(0xff_ff);
  });

  // Lengths 0 to 40 cover whole 8-byte steps, the byte-at-a-time tail, and both together.
  it("matches the bitwise definition for every length from 0 to 40", () => {
    for (let length = 0; length <= 40; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 151 + length * 37) & 0xff);

      expect(computeCrc16(bytes), `length ${String(length)}`).toBe(bitwise(bytes));
    }
  });

  it("matches the bitwise definition on a subarray that starts at an odd offset", () => {
    const bytes = Uint8Array.from({ length: 101 }, (_, i) => (i * 73) & 0xff).subarray(1);

    expect(computeCrc16(bytes)).toBe(bitwise(bytes));
  });
});
