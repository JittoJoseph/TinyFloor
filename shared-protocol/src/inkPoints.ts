/**
 * A stroke's points, packed: the first point as 32-bit floats, every one after
 * as the step from the one before in 16-bit floats, and with a pen, how hard
 * it pressed as a byte; base64, so it travels and keeps as a short string. A
 * stroke of 300 points is about 1.6 KB, against about 4 KB as JSON numbers.
 *
 * Each step is taken from the point as it will be read back, not as drawn,
 * so the rounding of one step never adds up along a long stroke.
 */

/** Points in, flat: x, y pairs, or x, y, pressure triples with `pen`. */
export function encodeInk(points: readonly number[], pen: boolean): string {
  const dims = pen ? 3 : 2;
  const count = Math.floor(points.length / dims);
  if (!count) return "";
  const step = pen ? 5 : 4;
  const bytes = new Uint8Array(8 + (pen ? 1 : 0) + (count - 1) * step);
  const view = new DataView(bytes.buffer);
  let x = Math.fround(points[0]);
  let y = Math.fround(points[1]);
  view.setFloat32(0, x, true);
  view.setFloat32(4, y, true);
  let at = 8;
  if (pen) bytes[at++] = pressureByte(points[2]);
  for (let i = 1; i < count; i++) {
    const dx = toHalf(points[i * dims] - x);
    const dy = toHalf(points[i * dims + 1] - y);
    view.setUint16(at, dx, true);
    view.setUint16(at + 2, dy, true);
    at += 4;
    // Carried on from where the reader will be, so error doesn't build up.
    x += fromHalf(dx);
    y += fromHalf(dy);
    if (pen) bytes[at++] = pressureByte(points[i * dims + 2]);
  }
  return toBase64(bytes);
}

/**
 * Points out, flat, as `encodeInk` took them (pressure back as 0 to 1). A
 * stroke that can't be read (one kept before strokes were checked through,
 * see `inkFits`) is a single dot where it starts, never an error: one bad
 * stroke mustn't stop a board being drawn.
 */
export function decodeInk(packed: string, pen: boolean): number[] {
  if (!packed) return [];
  try {
    const out = unpack(packed, pen);
    if (out.length >= (pen ? 3 : 2) && out.every(Number.isFinite)) return out;
  } catch {
    // Not base64, or too short to hold a point.
  }
  return pen ? [0, 0, 0.5] : [0, 0];
}

/**
 * Whether a packed stroke is one `encodeInk` could have made: base64 of whole
 * points, at most `most` of them, every one a finite number no farther than
 * `reach` from the stroke's start (and the start no farther than that from
 * the shape's own place). Checked before a stroke is kept.
 */
export function inkFits(packed: string, pen: boolean, most: number, reach: number): boolean {
  if (packed.length % 4) return false;
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(packed);
  } catch {
    return false;
  }
  const first = 8 + (pen ? 1 : 0);
  const step = pen ? 5 : 4;
  if (bytes.length < first || (bytes.length - first) % step || 1 + (bytes.length - first) / step > most) return false;
  const out = unpack(packed, pen, bytes);
  const dims = pen ? 3 : 2;
  for (let i = 0; i < out.length; i++) {
    const value = out[i];
    if (!Number.isFinite(value) || (i % dims < 2 && Math.abs(value) > reach)) return false;
  }
  return true;
}

function unpack(packed: string, pen: boolean, given?: Uint8Array): number[] {
  const bytes = given ?? fromBase64(packed);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  let x = view.getFloat32(0, true);
  let y = view.getFloat32(4, true);
  let at = 8;
  out.push(x, y);
  if (pen) out.push(bytes[at++] / 255);
  const step = pen ? 5 : 4;
  while (at + step <= bytes.length) {
    x += fromHalf(view.getUint16(at, true));
    y += fromHalf(view.getUint16(at + 2, true));
    at += 4;
    out.push(x, y);
    if (pen) out.push(bytes[at++] / 255);
  }
  return out;
}

/** How many points a packed stroke holds, without unpacking it. */
export function inkCount(packed: string, pen: boolean): number {
  const bytes = Math.floor((packed.replace(/=+$/, "").length * 3) / 4);
  const first = 8 + (pen ? 1 : 0);
  return bytes < first ? 0 : 1 + Math.floor((bytes - first) / (pen ? 5 : 4));
}

const pressureByte = (value: number | undefined) => Math.max(0, Math.min(255, Math.round((value ?? 0.5) * 255)));

const floatView = new DataView(new ArrayBuffer(4));

/** A number as a 16-bit float's bits (round to nearest; too big becomes infinity, too small zero). */
function toHalf(value: number): number {
  floatView.setFloat32(0, value);
  const bits = floatView.getUint32(0);
  const sign = (bits >>> 16) & 0x8000;
  const exponent = ((bits >>> 23) & 0xff) - 127 + 15;
  let mantissa = bits & 0x7fffff;
  if (exponent <= 0) {
    if (exponent < -10) return sign;
    mantissa |= 0x800000;
    const shift = 14 - exponent;
    const half = mantissa >> shift;
    const round = (mantissa >> (shift - 1)) & 1;
    return sign | (half + round);
  }
  if (exponent >= 31) return sign | 0x7c00;
  const half = sign | (exponent << 10) | (mantissa >> 13);
  // Round to nearest: a carry into the exponent is still the right number.
  return half + ((mantissa >> 12) & 1);
}

function fromHalf(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const mantissa = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (mantissa / 1024);
  if (exponent === 31) return mantissa ? NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + mantissa / 1024);
}

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
