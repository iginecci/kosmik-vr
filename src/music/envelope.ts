// Courbes d'automation : des points [temps depuis le début de la note (s), valeur]
// reliés en ligne droite. Toute variation d'amplitude passe par elles : jamais de
// saut de valeur, donc jamais de clic.

export type Curve = ReadonlyArray<readonly [number, number]>;
/** Valeur fixe, ou courbe qui évolue pendant la note. */
export type Auto = number | Curve;

export function valueAt(c: Auto, t: number): number {
  if (typeof c === 'number') return c;
  if (t <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    const [t1, v1] = c[i];
    if (t < t1) {
      const [t0, v0] = c[i - 1];
      return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  return c[c.length - 1][1];
}

/** Moyenne d'une courbe sur son étendue. */
export function meanOf(c: Auto): number {
  if (typeof c === 'number') return c;
  const span = c[c.length - 1][0] - c[0][0];
  if (span <= 0) return c[0][1];
  let area = 0;
  for (let i = 1; i < c.length; i++) area += ((c[i][1] + c[i - 1][1]) / 2) * (c[i][0] - c[i - 1][0]);
  return area / span;
}

/**
 * Programme `c` × `scale` sur `param`. L'instant `offset` de la note sonne au
 * temps `when` du contexte audio (offset > 0 : note reprise en cours de route).
 */
export function automate(
  param: AudioParam,
  c: Auto,
  when: number,
  offset = 0,
  scale = 1,
  min = -Infinity,
  max = Infinity,
) {
  const v = (x: number) => Math.min(max, Math.max(min, x * scale));
  param.setValueAtTime(v(valueAt(c, offset)), when);
  if (typeof c === 'number') return;
  let last = when;
  for (const [t, value] of c) {
    const at = when + t - offset;
    if (at <= last) continue;
    param.linearRampToValueAtTime(v(value), at);
    last = at;
  }
}

/**
 * Enveloppe d'amplitude. Part toujours de 0 ; une note reprise en cours de route
 * rejoint sa courbe en `fade` secondes au lieu de démarrer à plein niveau.
 */
export function automateAmp(param: AudioParam, c: Curve, when: number, offset: number, fade: number, scale: number) {
  param.setValueAtTime(0, when);
  let last = when;
  let join = 0;
  if (offset > 0) {
    join = offset + Math.max(0.005, fade);
    last = when + join - offset;
    param.linearRampToValueAtTime(valueAt(c, join) * scale, last);
  }
  for (const [t, value] of c) {
    if (t <= join) continue;
    const at = when + t - offset;
    if (at <= last) continue;
    param.linearRampToValueAtTime(value * scale, at);
    last = at;
  }
}

/** Extinction exponentielle jusqu'à −60 dB, approchée par des segments. */
function pushDecay(pts: Array<[number, number]>, t0: number, v0: number, length: number) {
  const r = Math.max(0.01, length);
  const n = r > 0.3 ? 10 : 3;
  for (let i = 1; i <= n; i++) {
    const x = i / n;
    pts.push([t0 + r * x, i === n ? 0 : v0 * Math.exp(-6.9 * x)]);
  }
}

/**
 * Enveloppe de nappe : montée en cosinus surélevé pendant `attack` (départ et
 * arrivée en douceur), tenue jusqu'à `hold`, extinction exponentielle en
 * `release`. La montée va toujours à son terme.
 */
export function swell(attack: number, hold: number, release: number): Curve {
  const a = Math.max(0.005, attack);
  const pts: Array<[number, number]> = [[0, 0]];
  const n = a > 0.3 ? 12 : 2;
  for (let i = 1; i <= n; i++) pts.push([(a * i) / n, 0.5 - 0.5 * Math.cos((Math.PI * i) / n)]);
  const h = Math.max(a, hold);
  if (h > a) pts.push([h, 1]);
  pushDecay(pts, h, 1, release);
  return pts;
}

/** Enveloppe percussive : attaque courte, puis extinction exponentielle (−60 dB) en `decay`. */
export function strike(attack: number, decay: number): Curve {
  const a = Math.max(0.002, attack);
  const pts: Array<[number, number]> = [
    [0, 0],
    [a, 1],
  ];
  pushDecay(pts, a, 1, decay);
  return pts;
}
