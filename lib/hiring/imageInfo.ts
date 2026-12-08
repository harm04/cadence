/** Reads the type and size of a PNG or JPEG from its first bytes. Checks the real bytes, not the file name. */
export interface ImageInfo {
  type: 'png' | 'jpeg';
  width: number;
  height: number;
}

export function imageInfo(b: Buffer): ImageInfo | null {
  if (b.length > 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    if (b.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { type: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i += 1;
        continue;
      }
      const m = b[i + 1]!;
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

export const MAX_IMAGE_BYTES = 1024 * 1024;
export const MIN_IMAGE_SIDE = 100;

export function checkImage(b: Buffer): { ok: true; info: ImageInfo } | { ok: false; message: string } {
  if (b.length > MAX_IMAGE_BYTES) return { ok: false, message: 'That image is over 1 MB. Use a smaller file.' };
  const info = imageInfo(b);
  if (!info) return { ok: false, message: 'Upload a PNG or JPEG image.' };
  if (info.width < MIN_IMAGE_SIDE || info.height < MIN_IMAGE_SIDE) return { ok: false, message: 'The image is too small. Use at least 100 by 100 pixels.' };
  return { ok: true, info };
}
