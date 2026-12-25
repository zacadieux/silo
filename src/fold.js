/**
 * Text as people type it in a search box: lower case, no accents, no punctuation.
 * "Amélie" -> "amelie", "Spider-Man: Homecoming" -> "spiderman homecoming"
 */
export function fold(s) {
  if (s === null || s === undefined) return '';
  let t = String(s).toLowerCase();
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(t)) {
    t = t.normalize('NFD').replace(/\p{M}+/gu, '')
      .replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/[’‘“”–—·…]/g, '');
  }
  return t.replace(/['"`.,:;!?()\-]/g, '').replace(/\s+/g, ' ').trim();
}
