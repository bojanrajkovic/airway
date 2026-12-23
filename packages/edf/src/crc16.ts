// Computes CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF, no reflection), the
// checksum that ends every data record on the card. Each step reads 8 bytes through 8 lookup
// tables (slice-by-8). On the card's records, slice-by-8 runs about 4x faster than a one-table
// CRC that reads a byte per step.

// T0 is the usual byte table. `advance` builds each later table by feeding one more zero byte
// through the CRC, so `Tn[b]` is the CRC update for byte `b` followed by `n` zero bytes.
// Uint16Array stores only the low 16 bits of each value, so the shifts that build the tables can
// skip the 0xFFFF mask.
const T0 = Uint16Array.from({ length: 256 }, (_, i) => {
  let crc = i << 8;

  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc & 0x80_00) === 0 ? crc << 1 : (crc << 1) ^ 0x10_21;
  }

  return crc;
});
const advance = (table: Uint16Array): Uint16Array =>
  table.map((value) => (value << 8) ^ (T0[value >> 8] ?? 0));
const T1 = advance(T0);
const T2 = advance(T1);
const T3 = advance(T2);
const T4 = advance(T3);
const T5 = advance(T4);
const T6 = advance(T5);
const T7 = advance(T6);

/**
 * Returns the CRC-16/CCITT-FALSE of `bytes`. The CRC starts from `initial`, which defaults to
 * 0xFFFF. To continue a CRC over more bytes, pass the earlier CRC as `initial`.
 */
export function computeCrc16(bytes: Uint8Array, initial = 0xff_ff): number {
  // Two 32-bit loads per step cost less than eight byte loads. They're big-endian, so each word's
  // top byte is the earliest byte.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let crc = initial;
  let i = 0;
  const whole = bytes.length - (bytes.length % 8);

  for (; i < whole; i += 8) {
    const high = view.getUint32(i) ^ (crc << 16);
    const low = view.getUint32(i + 4);

    crc =
      (T7[high >>> 24] ?? 0) ^
      (T6[(high >>> 16) & 0xff] ?? 0) ^
      (T5[(high >>> 8) & 0xff] ?? 0) ^
      (T4[high & 0xff] ?? 0) ^
      (T3[low >>> 24] ?? 0) ^
      (T2[(low >>> 16) & 0xff] ?? 0) ^
      (T1[(low >>> 8) & 0xff] ?? 0) ^
      (T0[low & 0xff] ?? 0);
  }

  for (; i < bytes.length; i += 1) {
    crc = ((T0[(crc >> 8) ^ (bytes[i] ?? 0)] ?? 0) ^ (crc << 8)) & 0xff_ff;
  }

  return crc;
}
