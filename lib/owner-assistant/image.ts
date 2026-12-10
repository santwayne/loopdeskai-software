/**
 * Photo helpers for the owner's WhatsApp assistant (pure, unit-tested).
 * Bug list 10 Dec 2026: faces cut / covered on posters, low-quality photos
 * upscaled without a word.
 */

/** Pixel size from the file header (PNG, JPEG, WebP). null = unknown format. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  // PNG: IHDR right after the 8-byte signature.
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  // JPEG: walk the segments to the first SOFn.
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = (b[i + 2] << 8) | b[i + 3];
      const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (sof) return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
      i += 2 + len;
    }
    return null;
  }
  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X.
  if (b.length > 30 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === "VP8X") return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (chunk === "VP8L") { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
    if (chunk === "VP8 ") return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
  }
  return null;
}

/** Shorter side under this = it will look soft on a 1080 px poster. */
export const LOW_RES_PX = 800;
export const isLowRes = (w?: number | null, h?: number | null) => !!w && !!h && Math.min(w, h) < LOW_RES_PX;

/** Where the faces are, as fractions of the photo (x/y = centre of all faces, top/bottom = their vertical span). */
export type Focus = { x: number; y: number; top: number; bottom: number };

/** No face data: keep the upper part, where heads usually are (never crop from the middle). */
export const DEFAULT_FOCUS: Focus = { x: 0.5, y: 0.36, top: 0.1, bottom: 0.62 };

const c01 = (n: unknown, d: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : d);

export function parseFocus(json: string | null | undefined): Focus {
  try {
    const j = json ? (JSON.parse(json) as Partial<Focus>) : null;
    if (!j) return DEFAULT_FOCUS;
    const top = c01(j.top, DEFAULT_FOCUS.top), bottom = Math.max(top, c01(j.bottom, DEFAULT_FOCUS.bottom));
    return { x: c01(j.x, 0.5), y: c01(j.y, (top + bottom) / 2), top, bottom };
  } catch { return DEFAULT_FOCUS; }
}

/** The AI's face boxes ({faces:[{x,y,w,h}]}, fractions) → one Focus, or null when it found no face. */
export function focusFromFaces(j: Record<string, unknown> | null): Focus | null {
  const faces = Array.isArray(j?.faces) ? (j!.faces as Array<Record<string, unknown>>) : [];
  const boxes = faces
    .map((f) => ({ x: c01(f.x, -1), y: c01(f.y, -1), w: c01(f.w, 0), h: c01(f.h, 0) }))
    .filter((f) => f.x >= 0 && f.y >= 0 && f.w > 0.01 && f.h > 0.01);
  if (!boxes.length) return null;
  const left = Math.min(...boxes.map((f) => f.x)), right = Math.max(...boxes.map((f) => Math.min(1, f.x + f.w)));
  const top = Math.min(...boxes.map((f) => f.y)), bottom = Math.max(...boxes.map((f) => Math.min(1, f.y + f.h)));
  // Hair and shoulders: a little room above and below the face boxes.
  const t = Math.max(0, top - (bottom - top) * 0.35), btm = Math.min(1, bottom + (bottom - top) * 0.25);
  return { x: (left + right) / 2, y: (t + btm) / 2, top: t, bottom: btm };
}

/**
 * Size and offset of a photo so it fills a frame (like object-fit: cover)
 * while keeping the faces inside it: centred on them, and never cutting the
 * top of a head when the frame can hold it (bug: groom's head cut off).
 */
export function coverCrop(iw: number, ih: number, fw: number, fh: number, focus: Focus = DEFAULT_FOCUS) {
  const s = Math.max(fw / iw, fh / ih);
  const w = Math.ceil(iw * s), h = Math.ceil(ih * s);
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  let left = clamp(fw / 2 - focus.x * w, fw - w, 0);
  let top = clamp(fh / 2 - focus.y * h, fh - h, 0);
  const margin = fh * 0.04;
  const faceTop = focus.top * h, faceBottom = focus.bottom * h;
  if (faceBottom - faceTop <= fh - 2 * margin) {
    if (faceTop + top < margin) top = clamp(margin - faceTop, fh - h, 0); // head would be cut: move down
    else if (faceBottom + top > fh - margin) top = clamp(fh - margin - faceBottom, fh - h, 0); // chin cut: move up
  } else {
    top = clamp(margin - faceTop, fh - h, 0); // faces taller than the frame: keep the heads
  }
  left = Math.round(left); top = Math.round(top);
  return { width: w, height: h, left, top };
}
