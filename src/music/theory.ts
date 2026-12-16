// Hauteurs, modes et hasard reproductible, pour écrire les sections musicales.

const PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Diapason. */
export const A4 = 440;

/**
 * Numéro MIDI d'une note : 'A4' = 69, 'C#3', 'Eb2'. Un nombre passe tel quel
 * (les décimales donnent des micro-intervalles : 69.5 = un quart de ton au-dessus de A4).
 */
export function midi(note: number | string): number {
  if (typeof note === 'number') return note;
  const m = /^([A-Ga-g])(#|b)?(-?\d)$/.exec(note.trim());
  if (!m) throw new Error(`Note illisible : « ${note} » (attendu : 'A4', 'C#3', 'Eb2' ou un numéro MIDI)`);
  const accidental = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 12 * (parseInt(m[3], 10) + 1) + PITCH_CLASS[m[1].toUpperCase()] + accidental;
}

/** Fréquence d'une note, en Hz. */
export function hz(note: number | string): number {
  return A4 * 2 ** ((midi(note) - 69) / 12);
}

/** Intervalles des modes, en demi-tons depuis la tonique. */
export const MODES = {
  ionien: [0, 2, 4, 5, 7, 9, 11],
  dorien: [0, 2, 3, 5, 7, 9, 10],
  phrygien: [0, 1, 3, 5, 7, 8, 10],
  lydien: [0, 2, 4, 6, 7, 9, 11],
  mixolydien: [0, 2, 4, 5, 7, 9, 10],
  eolien: [0, 2, 3, 5, 7, 8, 10],
  pentaMineure: [0, 3, 5, 7, 10],
  pentaMajeure: [0, 2, 4, 7, 9],
} as const;

/** Notes (MIDI) d'un mode depuis une tonique, sur `octaves` octaves, tonique finale comprise. */
export function scale(root: number | string, mode: readonly number[], octaves = 1): number[] {
  const r = midi(root);
  const out: number[] = [];
  for (let o = 0; o < octaves; o++) for (const i of mode) out.push(r + 12 * o + i);
  out.push(r + 12 * octaves);
  return out;
}

/**
 * Générateur pseudo-aléatoire reproductible (mulberry32). Même graine, mêmes
 * notes : le direct, les sauts et le rendu hors ligne entendent la même musique.
 */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Graine tirée d'un texte (FNV-1a). */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

export function between(rng: () => number, a: number, b: number): number {
  return a + (b - a) * rng();
}
