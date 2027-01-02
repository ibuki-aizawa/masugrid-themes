// 画像の中身を確かめ、絵に要る部分だけを残して作り直す。撮影した場所などの情報や、画像の後ろに付けたほかのデータは残らない。
// 種類は、ファイルの名前ではなく中身で決める。

export const IMAGE_LIMITS = { bytes: 1_000_000, side: 4000 } as const;
export type Image = { data: Uint8Array; ext: "png" | "jpeg"; width: number; height: number };

const join = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** 使えない画像なら、その理由を返す */
export function cleanImage(data: Uint8Array): Image | string {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => data[i] === b), jpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (!png && !jpeg) return "PNG と JPEG のほかは使えません。PNG か JPEG に変えて貼り直してください";
  const made = png ? cleanPng(data) : cleanJpeg(data);
  if (!made) return "画像が壊れているか、特殊な形式です。PNG か JPEG で保存し直してください";
  if (made.data.length > IMAGE_LIMITS.bytes) return `1つ ${IMAGE_LIMITS.bytes / 1_000_000} MB までにしてください`;
  if (made.width > IMAGE_LIMITS.side || made.height > IMAGE_LIMITS.side) return `縦と横は ${IMAGE_LIMITS.side} px までにしてください（いま ${made.width}×${made.height} px）`;
  return made.width && made.height ? made : "画像の大きさが 0 です";
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (d: Uint8Array) => { let c = ~0; for (const b of d) c = CRC[(c ^ b) & 255]! ^ (c >>> 8); return ~c >>> 0; };
const KEEP = new Set(["IHDR", "PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "sBIT", "pHYs", "IDAT", "IEND"]);

function cleanPng(data: Uint8Array): Image | undefined {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength), out = [data.subarray(0, 8)];
  let width = 0, height = 0, pixels = false;
  for (let at = 8; at + 12 <= data.length;) {
    const size = v.getUint32(at), end = at + 12 + size;
    if (end > data.length) return undefined;
    const type = String.fromCharCode(...data.subarray(at + 4, at + 8));
    if ((at === 8) !== (type === "IHDR")) return undefined;
    if (type === "IHDR") { if (size !== 13) return undefined; width = v.getUint32(16); height = v.getUint32(20); }
    if (KEEP.has(type)) {
      if (crc(data.subarray(at + 4, end - 4)) !== v.getUint32(end - 4)) return undefined;
      out.push(data.subarray(at, end));
    } else if (/^[A-Z]/.test(type)) return undefined; // 知らないと描けない部分
    if (type === "IDAT") pixels = true;
    if (type === "IEND") return pixels && size === 0 ? { data: join(out), ext: "png", width, height } : undefined;
    at = end;
  }
  return undefined;
}

function cleanJpeg(data: Uint8Array): Image | undefined {
  const out = [data.subarray(0, 2)];
  let width = 0, height = 0, pixels = false;
  for (let at = 2; at + 2 <= data.length;) {
    if (data[at] !== 0xff) return undefined;
    const mark = data[at + 1]!;
    if (mark === 0xff) { at++; continue; } // 詰め物
    if (mark === 0xd9) return pixels && width ? { data: join([...out, data.subarray(at, at + 2)]), ext: "jpeg", width, height } : undefined;
    if (at + 4 > data.length) return undefined;
    const size = (data[at + 2]! << 8) | data[at + 3]!, end = at + 2 + size;
    if (size < 2 || end > data.length) return undefined;
    const frame = mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark);
    if (frame) {
      if (mark > 0xc2 || size < 8) return undefined; // ふつうの JPEG と、段階的に表示する JPEG だけ
      height = (data[at + 5]! << 8) | data[at + 6]!; width = (data[at + 7]! << 8) | data[at + 8]!;
    }
    // 残すのは、表(DQT、DHT)、区切り(DRI)、大きさ、絵と、色の決まり(JFIF の先頭と Adobe の印)だけ
    if (mark === 0xe0 && size >= 16 && data[at + 4] === 0x4a && data[at + 5] === 0x46 && data[at + 6] === 0x49 && data[at + 7] === 0x46) {
      const jfif = data.slice(at, at + 18); // 縮小画像は外す
      jfif[2] = 0; jfif[3] = 16; jfif[16] = 0; jfif[17] = 0;
      out.push(jfif);
    } else if (mark === 0xee && size === 14 && String.fromCharCode(...data.subarray(at + 4, at + 9)) === "Adobe") out.push(data.subarray(at, end));
    else if (frame || [0xdb, 0xc4, 0xdd, 0xda].includes(mark)) out.push(data.subarray(at, end));
    else if (!(mark >= 0xe0 && mark <= 0xef) && mark !== 0xfe) return undefined;
    at = end;
    if (mark === 0xda) { // 絵の中身。次の印まで
      let to = at;
      while (to + 1 < data.length && !(data[to] === 0xff && data[to + 1] !== 0 && !(data[to + 1]! >= 0xd0 && data[to + 1]! <= 0xd7) && data[to + 1] !== 0xff)) to++;
      if (to + 1 >= data.length) return undefined;
      out.push(data.subarray(at, to));
      pixels = true;
      at = to;
    }
  }
  return undefined;
}
