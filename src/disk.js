// Free space on the drive that holds a folder (the nearest existing parent if the folder isn't there yet).
import fs from 'node:fs';
import path from 'node:path';

export function diskSpace(dir) {
  let p = path.resolve(dir);
  for (;;) {
    try {
      const s = fs.statfsSync(p);
      return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
    } catch {
      const up = path.dirname(p);
      if (up === p) return null;
      p = up;
    }
  }
}

/** A drive is low on space below 10 GB free or 5% of its size, whichever is smaller. */
export const isLow = (d) => !!d && d.free < Math.min(10e9, d.total * 0.05);
