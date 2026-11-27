// Writes a minimal Blu-ray (PGS/.sup) subtitle file for tests: one solid white box shown from `from` to `to` seconds.
import fs from 'node:fs';

function seg(type, pts, body) {
  const h = Buffer.alloc(13);
  h.write('PG', 0);
  h.writeUInt32BE(Math.round(pts * 90000), 2);
  h.writeUInt32BE(0, 6);
  h.writeUInt8(type, 10);
  h.writeUInt16BE(body.length, 11);
  return Buffer.concat([h, body]);
}
const u16 = (...n) => Buffer.from(n.flatMap((v) => [v >> 8, v & 255]));

export function writeSup(file, { width, height, box = [40, 40, 120, 60], from = 0, to = 2 }) {
  const [x, y, w, h] = box;
  const pcs = (objects, state) => Buffer.concat([u16(width, height), Buffer.from([0x10]), u16(state ? 0 : 1), Buffer.from([state, 0, 0, objects ? 1 : 0]),
    objects ? Buffer.concat([u16(0), Buffer.from([0, 0]), u16(x, y)]) : Buffer.alloc(0)]);
  const wds = Buffer.concat([Buffer.from([1, 0]), u16(x, y, w, h)]);
  const pds = Buffer.from([0, 0, 1, 235, 128, 128, 255]); // palette entry 1: opaque white
  const rows = [];
  for (let r = 0; r < h; r++) rows.push(Buffer.from([0, 0xc0 | (w >> 8), w & 255, 1, 0, 0]));
  const rle = Buffer.concat(rows);
  const len = rle.length + 4;
  const ods = Buffer.concat([u16(0), Buffer.from([0, 0xc0, len >> 16, (len >> 8) & 255, len & 255]), u16(w, h), rle]);
  fs.writeFileSync(file, Buffer.concat([
    seg(0x16, from, pcs(true, 0x80)), seg(0x17, from, wds), seg(0x14, from, pds), seg(0x15, from, ods), seg(0x80, from, Buffer.alloc(0)),
    seg(0x16, to, pcs(false, 0)), seg(0x17, to, wds), seg(0x80, to, Buffer.alloc(0)),
  ]));
}
