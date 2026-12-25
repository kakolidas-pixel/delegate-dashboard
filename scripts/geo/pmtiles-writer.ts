/** A minimal PMTiles version 3 writer. The `pmtiles` package reads the format but does not write it. */
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { zxyToTileId } from "pmtiles";

export const TILE_TYPE = { mvt: 1, png: 2 } as const;
const GZIP = 2;
const NONE = 1;
const HEADER_BYTES = 127;
/** Readers fetch the first 16 KiB and expect the whole root directory in it. */
const ROOT_LIMIT = 16_384 - HEADER_BYTES;

type Entry = { id: number; offset: number; length: number; run: number };

function directory(entries: Entry[]): Buffer {
  const bytes: number[] = [];
  const varint = (n: number) => {
    while (n >= 0x80) {
      bytes.push((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    bytes.push(n);
  };
  varint(entries.length);
  let last = 0;
  for (const e of entries) {
    varint(e.id - last);
    last = e.id;
  }
  for (const e of entries) varint(e.run);
  for (const e of entries) varint(e.length);
  // Zero means "straight after the previous one".
  entries.forEach((e, i) => varint(i > 0 && e.offset === entries[i - 1]!.offset + entries[i - 1]!.length ? 0 : e.offset + 1));
  return gzipSync(Buffer.from(bytes));
}

export type Archive = { type: keyof typeof TILE_TYPE; minZoom: number; maxZoom: number; metadata: object };

export class PMTilesWriter {
  private readonly tiles: { id: number; key: string }[] = [];
  private readonly contents = new Map<string, Buffer>();

  /** Vector tiles are compressed here; PNG is already compressed. Identical tiles are stored once. */
  add(z: number, x: number, y: number, data: Uint8Array, compress: boolean) {
    const key = createHash("sha1").update(data).digest("hex");
    if (!this.contents.has(key)) this.contents.set(key, compress ? gzipSync(data) : Buffer.from(data));
    this.tiles.push({ id: zxyToTileId(z, x, y), key });
  }

  finish({ type, minZoom, maxZoom, metadata }: Archive): Buffer {
    this.tiles.sort((a, b) => a.id - b.id);
    const offsets = new Map<string, number>();
    const data: Buffer[] = [];
    const entries: Entry[] = [];
    let end = 0;
    for (const { id, key } of this.tiles) {
      const content = this.contents.get(key)!;
      let offset = offsets.get(key);
      if (offset === undefined) {
        offset = end;
        offsets.set(key, offset);
        data.push(content);
        end += content.length;
      }
      const previous = entries.at(-1);
      if (previous && previous.offset === offset && id === previous.id + previous.run) previous.run++;
      else entries.push({ id, offset, length: content.length, run: 1 });
    }

    let root = directory(entries);
    let leaves = Buffer.alloc(0);
    for (let size = 4096; root.length > ROOT_LIMIT; size *= 2) {
      const pointers: Entry[] = [];
      const parts: Buffer[] = [];
      let at = 0;
      for (let i = 0; i < entries.length; i += size) {
        const leaf = directory(entries.slice(i, i + size));
        pointers.push({ id: entries[i]!.id, offset: at, length: leaf.length, run: 0 });
        parts.push(leaf);
        at += leaf.length;
      }
      root = directory(pointers);
      leaves = Buffer.concat(parts);
    }

    const meta = gzipSync(Buffer.from(JSON.stringify(metadata)));
    const header = Buffer.alloc(HEADER_BYTES);
    header.write("PMTiles", 0, "ascii");
    header.writeUInt8(3, 7);
    const rootAt = HEADER_BYTES;
    const metaAt = rootAt + root.length;
    const leavesAt = metaAt + meta.length;
    const dataAt = leavesAt + leaves.length;
    [rootAt, root.length, metaAt, meta.length, leavesAt, leaves.length, dataAt, end, this.tiles.length, entries.length, offsets.size].forEach((n, i) =>
      header.writeBigUInt64LE(BigInt(n), 8 + i * 8),
    );
    header.writeUInt8(1, 96); // clustered
    header.writeUInt8(GZIP, 97);
    header.writeUInt8(type === "mvt" ? GZIP : NONE, 98);
    header.writeUInt8(TILE_TYPE[type], 99);
    header.writeUInt8(minZoom, 100);
    header.writeUInt8(maxZoom, 101);
    header.writeInt32LE(-180e7, 102);
    header.writeInt32LE(-850511287, 106);
    header.writeInt32LE(180e7, 110);
    header.writeInt32LE(850511287, 114);
    header.writeUInt8(minZoom, 118);
    return Buffer.concat([header, root, meta, leaves, ...data]);
  }
}
