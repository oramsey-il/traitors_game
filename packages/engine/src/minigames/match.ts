/** Loose answer matching for typed answers: case, accents, punctuation, "the", small typos. */

export function normalise(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\bst\.?\s/g, 'saint ')
    .replace(/\bmt\.?\s/g, 'mount ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

/** Edit distance counting a swap of two neighbouring letters as one edit (optimal string alignment). */
export function levenshtein(a: string, b: string, cap = 3): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
      if (v < best) best = v;
    }
    if (best > cap) return cap + 1;
  }
  return d[a.length]![b.length]!;
}

/** Allowed typo distance for an answer of this length. */
const tolerance = (len: number) => (len >= 9 ? 2 : len >= 5 ? 1 : 0);

/**
 * Index of the answer that `raw` names, or null. Exact (normalised) matches
 * win; otherwise the closest answer within the typo tolerance, if unique.
 */
export function matchAnswer(raw: string, answers: Array<{ a: string; alt?: string[] }>): number | null {
  const n = normalise(raw);
  if (!n) return null;
  const forms = answers.map((x) => [x.a, ...(x.alt ?? [])].map(normalise));
  const exact = forms.findIndex((fs) => fs.includes(n));
  if (exact !== -1) return exact;
  let best: number | null = null;
  let bestD = Infinity;
  let clash = false;
  forms.forEach((fs, i) => {
    for (const f of fs) {
      const d = levenshtein(n, f);
      if (d > tolerance(f.length)) continue;
      if (d < bestD) {
        bestD = d;
        best = i;
        clash = false;
      } else if (d === bestD && best !== i) clash = true;
    }
  });
  return clash ? null : best;
}
