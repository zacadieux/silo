// Older subtitle files are often saved in a regional 8-bit encoding instead of UTF-8. ffmpeg refuses those,
// so they're re-saved as UTF-8 first. The language in the file name says which encoding to expect.
const BY_LANGUAGE = {
  'windows-1250': ['pl', 'pol', 'cs', 'cze', 'ces', 'sk', 'slo', 'slk', 'hu', 'hun', 'sl', 'slv', 'hr', 'hrv', 'ro', 'rum', 'ron', 'bs', 'bos'],
  'windows-1251': ['ru', 'rus', 'uk', 'ukr', 'bg', 'bul', 'sr', 'srp', 'mk', 'mac', 'mkd', 'be', 'bel'],
  'windows-1253': ['el', 'gre', 'ell'],
  'windows-1254': ['tr', 'tur'],
  'windows-1255': ['he', 'heb'],
  'windows-1256': ['ar', 'ara', 'fa', 'per', 'fas'],
  'windows-1257': ['lt', 'lit', 'lv', 'lav', 'et', 'est'],
  'windows-1258': ['vi', 'vie'],
  shift_jis: ['ja', 'jpn'],
  gb18030: ['zh', 'chi', 'zho', 'zh-cn'],
  big5: ['zh-tw', 'zh-hk'],
  'euc-kr': ['ko', 'kor'],
  'windows-874': ['th', 'tha'],
};
const CHARSET = new Map(Object.entries(BY_LANGUAGE).flatMap(([cs, langs]) => langs.map((l) => [l, cs])));

/** The file's text if it needs re-saving as UTF-8, or null when it's fine as it is (UTF-8, or UTF-16 with its marker). */
export function legacyText(buf, language) {
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) return null;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return null; } catch { /* not UTF-8 */ }
  return new TextDecoder(CHARSET.get(String(language || '').toLowerCase()) || 'windows-1252').decode(buf);
}
