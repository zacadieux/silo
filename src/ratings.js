// Age ratings (MPAA, US TV, UK BBFC, German FSK, plain ages) mapped to five levels, so a kids profile
// can be limited to "up to PG" whatever country the NFO came from.
//   0 All ages · 1 Kids (PG, TV-Y7, 6+) · 2 Teens (PG-13, TV-14, 12+) · 3 Adults (R, TV-MA, 15/16+) · 4 Adults only (NC-17, 18+)
export const LEVELS = ['All ages', 'Kids (PG / TV-Y7)', 'Teens (PG-13 / TV-14)', 'Adults (R / TV-MA)', 'Adults only (NC-17 / 18)'];

const TABLE = [
  [0, ['G', 'TV-Y', 'TV-G', 'U', 'E', 'ALL', 'A', 'AL', 'APPROVED', 'PASSED', 'TP', 'L']],
  [1, ['PG', 'TV-Y7', 'TV-Y7-FV', 'TV-PG', 'UC']],
  [2, ['PG-13', 'TV-14', '12A', '12PG']],
  [3, ['R', 'TV-MA', 'M', 'MA15+', 'MA']],
  [4, ['NC-17', 'X', 'R18', 'R18+', 'NR-18']],
];
const BY_CODE = new Map(TABLE.flatMap(([lvl, codes]) => codes.map((c) => [c, lvl])));

/** Clean up an NFO rating string: "Rated PG-13", "US:PG-13", "de:FSK 12" → "PG-13" / "FSK 12". */
export function cleanRating(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  // Several countries: "US:PG-13 / GB:12A" → prefer US, else the first.
  const parts = s.split(/\s*[/|,]\s*/).filter(Boolean);
  s = parts.find((p) => /^us:/i.test(p)) || parts[0] || s;
  s = s.replace(/^[a-z]{2,3}\s*:\s*/i, '').replace(/^rated\s+/i, '').replace(/\s+for\s.*$/i, '').trim();
  return s && !/^(nr|not rated|unrated|none|n\/a)$/i.test(s) ? s.slice(0, 20) : null;
}

/** Level 0–4 for a rating, or null if unknown. */
export function ratingLevel(raw) {
  const s = cleanRating(raw);
  if (!s) return null;
  const up = s.toUpperCase();
  if (BY_CODE.has(up)) return BY_CODE.get(up);
  // Ages: "FSK 12", "12", "16+", "PEGI 7", "K-12" …
  const age = up.match(/(\d{1,2})\s*\+?$/);
  if (age) {
    const n = Number(age[1]);
    return n <= 3 ? 0 : n <= 8 ? 1 : n <= 14 ? 2 : n <= 17 ? 3 : 4;
  }
  return null;
}
