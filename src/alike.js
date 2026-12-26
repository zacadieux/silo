// How much two titles look alike, for matching with online entries and episode lists.
import { fold } from './fold.js';

export const titleKey = (s) => fold(String(s || '').replace(/&/g, ' and ')).replace(/^(the|a|an) /, '');

/** 0 (nothing in common) to 1 (the same apart from case, accents, punctuation and a leading article). */
export function alike(a, b) {
  const [x, y] = [titleKey(a), titleKey(b)];
  if (!x || !y) return 0;
  if (x === y) return 1;
  const [s, l] = x.length < y.length ? [x, y] : [y, x];
  if (l.startsWith(`${s} `)) return Math.max(0.6, s.length / l.length); // "Alien" / "Alien Directors Cut"
  const [p, r] = [new Set(x.split(' ')), new Set(y.split(' '))];
  const both = [...p].filter((w) => r.has(w)).length;
  return (both / (p.size + r.size - both)) * 0.9;
}
