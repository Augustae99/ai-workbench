/**
 * 很小的 zip 读取：只为读 ChatGPT / Claude 导出的压缩包和 Word 文件，不带第三方库。
 * 读中央目录拿到每个文件的位置，只解压要的那几个（不压缩的直接拿，deflate 用浏览器自带的 DecompressionStream）。
 * 浏览器和 Node 22 都有 DecompressionStream，前后端共用。
 */

export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** 列出压缩包里的文件；不是 zip 或坏了就抛错。 */
export function zipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i -= 1) {
    if (view.getUint32(i, true) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("这不是一个能打开的压缩包。");
  let count = view.getUint16(end + 10, true);
  let dirOffset = view.getUint32(end + 16, true);
  // zip64：条目多或文件大时，真正的数字在 zip64 记录里。
  if (count === 0xffff || dirOffset === 0xffffffff) {
    const locator = end - 20;
    if (locator >= 0 && view.getUint32(locator, true) === 0x07064b50) {
      const rec = Number(view.getBigUint64(locator + 8, true));
      if (view.getUint32(rec, true) === 0x06064b50) {
        count = Number(view.getBigUint64(rec + 32, true));
        dirOffset = Number(view.getBigUint64(rec + 48, true));
      }
    }
  }
  const out: ZipEntry[] = [];
  const decoder = new TextDecoder();
  let p = dirOffset;
  for (let i = 0; i < count && p + 46 <= bytes.length; i += 1) {
    if (view.getUint32(p, true) !== CENTRAL) break;
    const method = view.getUint16(p + 10, true);
    let compressedSize = view.getUint32(p + 20, true);
    let size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    let offset = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    // zip64 的大小和位置在附加字段里。
    let q = p + 46 + nameLen;
    const extraEnd = q + extraLen;
    while (q + 4 <= extraEnd) {
      const id = view.getUint16(q, true);
      const len = view.getUint16(q + 2, true);
      if (id === 0x0001) {
        let r = q + 4;
        if (size === 0xffffffff) {
          size = Number(view.getBigUint64(r, true));
          r += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = Number(view.getBigUint64(r, true));
          r += 8;
        }
        if (offset === 0xffffffff) offset = Number(view.getBigUint64(r, true));
      }
      q += 4 + len;
    }
    if (!name.endsWith("/")) out.push({ name, method, compressedSize, size, offset });
    p = extraEnd + commentLen;
  }
  return out;
}

/** 解出一个文件的内容（字节）。只认「不压缩」和 deflate 两种，别的抛错。 */
export async function zipRead(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.offset, true) !== LOCAL) throw new Error("压缩包里的文件坏了。");
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error("这个压缩包用了打不开的压缩方式。");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function zipText(bytes: Uint8Array, entry: ZipEntry): Promise<string> {
  return new TextDecoder().decode(await zipRead(bytes, entry));
}
