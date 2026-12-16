// La partition : la suite des tableaux, calée sur le temps de la pièce.
//
// Les transitions passent par la brume : le tableau sortant s'y dissout, puis
// le suivant en émerge. Un seul effet raymarché est donc rendu à la fois (pas
// de double coût pendant un fondu) et la luminosité ne varie jamais vite.

import type { EffectId } from './effects';
import type { MusicId } from './music/sections';

type Vec3 = [number, number, number];

/**
 * Parcours : une ligne brisée dont chaque coin est arrondi par une courbe de
 * Bézier cubique (point de contrôle doublé au coin) : la courbure est nulle à
 * ses deux bouts, monte jusqu'au milieu du virage et retombe, sans à-coup.
 * Plus petit rayon d'un virage à 90° : blend / 3,77.
 */
export interface Route {
  /** Repère du parcours, en espace monde : trois axes orthonormés (colonnes de uTravelFrame). */
  frame: [Vec3, Vec3, Vec3];
  /**
   * Points de passage, en mètres, dans ce repère, depuis l'ancre (un lieu de
   * l'effet, uTravelAnchor). Le premier est le départ du spectateur.
   */
  points: Vec3[];
  /** Longueur prise de part et d'autre de chaque coin pour l'arrondir, en m. */
  blend: number;
}

export interface SectionDef {
  id: string;
  /** Durée du tableau, en secondes. */
  duration: number;
  effect: EffectId;
  /** Paramètres de l'effet (voir src/effects/index.ts). `speed` = vitesse d'évolution. */
  params?: Record<string, number>;
  /** Durée totale de la transition par la brume à l'ENTRÉE de ce tableau, en secondes. */
  mist: number;
  /** Section musicale jouée pendant ce tableau (src/music/sections/). */
  music: MusicId;
  /**
   * Voyage droit : vitesse de croisière du spectateur le long de l'axe du voyage,
   * en m/s, axes du monde (x droite, y haut, −z devant au démarrage). Voir TRAVEL_LIMITS.
   */
  travel?: [number, number, number];
  /**
   * Hélice autour d'un voyage droit : le chemin s'enroule autour de l'axe (la
   * vue, elle, ne tourne jamais). Le rayon décrit une arche, de 0 au départ à
   * `radius` à mi-chemin et de nouveau 0 à l'arrivée. `turns` = nombre de tours.
   */
  spiral?: { radius: number; turns: number };
  /**
   * Parcours, à la place de `travel` : parcouru en entier pendant le tableau, à
   * vitesse constante entre la mise en route et l'arrêt (sans ralentir dans les
   * virages : la courbure, elle, est vérifiée au chargement).
   */
  route?: Route;
}

/**
 * Règles de confort du voyage, vérifiées au chargement sur la trajectoire
 * réelle. La vue ne tourne jamais : seule la direction du déplacement change.
 * Accélération maximale en m/s² ; virage apparent maximal en °/s, c'est-à-dire
 * la vitesse à laquelle la direction du déplacement tourne (le point de fuite du
 * défilement glisse d'autant).
 */
export const TRAVEL_LIMITS = {
  /** Vitesse maximale, en m/s. */
  maxSpeed: 0.8,
  /** Durée de la mise en route et de l'arrêt, en s (accélération ≤ 1,5 × vitesse / RAMP). */
  ramp: 10,
  /** Voyage droit ou en hélice douce (`travel`, `spiral`). */
  travel: { maxAccel: 0.12, maxTurn: 3 },
  /**
   * Parcours (`route`) : plafonds relevés pour les virages vifs de l'archipel
   * (choix de l'utilisateur, « plus vif » : virage à 0,78 m/s sur 2,5 m de rayon).
   * Ne pas les relever davantage sans son accord.
   */
  route: { maxAccel: 0.25, maxTurn: 20 },
} as const;

export interface Section extends SectionDef {
  index: number;
  start: number;
  end: number;
}

/**
 * Archipel de géodes (tableau « trame ») : un cube de cristal de 20 m tous les
 * GEODE_CELL mètres, séparés par 10 m de vide. Le parcours va de centre de cube
 * en centre de cube, le long des tunnels.
 */
const GEODE_CELL = 30;
const H = Math.SQRT1_2;

// EN CHANTIER (étape 4) : « rosace » reste une variation provisoire du gyroïde,
// à remplacer par un vrai tableau. Voyages : montée le long de l'axe du mandala
// (ouverture) ; trois plongées dans l'archipel de géodes (trame) ; avancée (rosace).
const DEFS: SectionDef[] = [
  { id: 'ouverture', duration: 40, effect: 'gyroid', music: 'ouverture', mist: 12, params: { fold: 6, hue: 0.0 }, travel: [0, 0.3, 0] },
  {
    // Brume de 14 s : les premiers cubes, à 5,4 m, émergent en ~2,4 s au lieu de 1,7.
    id: 'trame', duration: 120, effect: 'geode', music: 'trame', mist: 14,
    params: { twist: 0.35, hue: 0.0, cell: GEODE_CELL },
    route: {
      // Axes des cubes : x vers l'avant en montant de 45°, y vers l'arrière en
      // montant de 45°, z à droite. Aucun n'est vertical : aucun tunnel ne
      // s'ouvre droit sous les pieds. Le long de x et de −y, on avance en zigzag :
      // on plonge, on remonte.
      frame: [[0, H, -H], [0, H, H], [1, 0, 0]],
      // Plus petit rayon 2,9 m : 0,2 m/s² et 15 °/s au plus fort de chaque virage.
      // Dans un carrefour, le virage passe à ≥ 2,7 m de l'arête la plus proche.
      blend: 11,
      points: [
        [0, GEODE_CELL / 2, 0], // dans le vide, au-dessus et en arrière du cube A
        [0, 0, 0], // A : on y plonge par sa face haute, on en ressort vers l'avant en montant
        [GEODE_CELL, 0, 0], // B : on y entre en montant, on en ressort en plongeant
        [GEODE_CELL, -GEODE_CELL, 0], // C : on y plonge, on en ressort en montant
        [GEODE_CELL * 1.5, -GEODE_CELL, 0], // dans le vide, après C
      ],
    },
  },
  { id: 'rosace', duration: 40, effect: 'gyroid', music: 'rosace', mist: 10, params: { fold: 9, hue: 0.62, speed: 0.7 }, travel: [0, 0, -0.4] },
];

/** Durée de la dissolution finale dans la brume, en secondes. */
const OUTRO = 12;

function build(defs: SectionDef[]): Section[] {
  let t = 0;
  return defs.map((d, index) => {
    const s: Section = { ...d, index, start: t, end: t + d.duration };
    t = s.end;
    return s;
  });
}

function smoothstep(a: number, b: number, x: number) {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

export const sections = build(DEFS);
export const totalDuration = sections[sections.length - 1].end;

/** Tableau en cours à l'instant t (le dernier une fois la pièce terminée). */
export function sectionAt(t: number): Section {
  return sections.find((s) => t < s.end) ?? sections[sections.length - 1];
}

/**
 * Présence d'un tableau à l'instant t : 0 = entièrement dans la brume, 1 = net.
 * Il émerge pendant la seconde moitié de sa transition d'entrée et se dissout
 * pendant la première moitié de la transition du tableau suivant.
 */
export function presenceOf(s: Section, t: number): number {
  if (t <= s.start || t >= s.end) return 0;
  const fadeIn = s.mist / 2;
  const fadeOut = (sections[s.index + 1]?.mist ?? OUTRO) / 2;
  return smoothstep(0, fadeIn, t - s.start) * (1 - smoothstep(s.end - fadeOut, s.end, t));
}

/**
 * Avancée le long du trajet, en secondes de vitesse de croisière (× vitesse =
 * mètres). La vitesse monte en douceur (smoothstep) pendant TRAVEL_LIMITS.ramp
 * secondes, reste constante, puis redescend à zéro avant la fin.
 */
function cruiseSeconds(D: number, tau: number): number {
  const R = Math.min(TRAVEL_LIMITS.ramp, D / 2);
  tau = Math.min(D, Math.max(0, tau));
  // Intégrale de smoothstep(u / R) entre 0 et k·R.
  const ramp = (k: number) => R * (k * k * k - (k * k * k * k) / 2);
  if (tau < R) return ramp(tau / R);
  if (tau < D - R) return R / 2 + (tau - R);
  return R / 2 + (D - 2 * R) + (R / 2 - ramp((D - tau) / R));
}

// --- Petite algèbre ------------------------------------------------------------------

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scl = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

// --- Géométrie d'un parcours ---------------------------------------------------------

/** Une courbe paramétrée par sa longueur : at(0) au départ, at(length) à l'arrivée. */
interface Path {
  length: number;
  at(s: number): Vec3;
}

function straight(a: Vec3, b: Vec3): Path {
  const d = sub(b, a);
  const length = len(d);
  return { length, at: (s) => add(a, scl(d, s / length)) };
}

// Gauss–Legendre à 5 points sur [a, b] : longueur d'arc exacte à 1e-9 près ici.
const GL_X = [0, -0.5384693101056831, 0.5384693101056831, -0.906179845938664, 0.906179845938664];
const GL_W = [0.5688888888888889, 0.4786286704993665, 0.4786286704993665, 0.2369268850561891, 0.2369268850561891];
function integrate(f: (u: number) => number, a: number, b: number) {
  const h = (b - a) / 2;
  let sum = 0;
  for (let i = 0; i < 5; i++) sum += GL_W[i] * f(a + h * (1 + GL_X[i]));
  return sum * h;
}

/**
 * Coin arrondi : Bézier cubique de p0 à p3 dont les deux points de contrôle
 * sont le coin c. Paramétrée par sa longueur (table + Newton), pour que la
 * vitesse du spectateur reste exactement constante dans le virage.
 */
function corner(p0: Vec3, c: Vec3, p3: Vec3): Path {
  const pos = (u: number): Vec3 =>
    add(add(scl(p0, (1 - u) ** 3), scl(c, 3 * u * (1 - u))), scl(p3, u ** 3));
  const speed = (u: number) =>
    len(add(add(scl(p0, -3 * (1 - u) ** 2), scl(c, 3 * (1 - 2 * u))), scl(p3, 3 * u * u)));
  const N = 64;
  const table = [0];
  for (let i = 0; i < N; i++) table.push(table[i] + integrate(speed, i / N, (i + 1) / N));
  const length = table[N];
  return {
    length,
    at(s) {
      s = Math.min(length, Math.max(0, s));
      let i = 0;
      while (i < N - 1 && table[i + 1] <= s) i++;
      let u = i / N + (s - table[i]) / speed(i / N);
      for (let k = 0; k < 4; k++) u -= (table[i] + integrate(speed, i / N, u) - s) / speed(u);
      return pos(Math.min(1, Math.max(0, u)));
    },
  };
}

function chain(pieces: Path[]): Path {
  const length = pieces.reduce((sum, p) => sum + p.length, 0);
  return {
    length,
    at(s) {
      for (const p of pieces) {
        if (s <= p.length) return p.at(Math.max(0, s));
        s -= p.length;
      }
      const last = pieces[pieces.length - 1];
      return last.at(last.length);
    },
  };
}

const paths = new Map<Route, Path>();

/** Le parcours d'un tableau, dans le repère du parcours (mètres depuis l'ancre). */
function routePath(r: Route): Path {
  let path = paths.get(r);
  if (path) return path;
  const { points: P, blend } = r;
  const dirs = P.slice(1).map((p, i) => scl(sub(p, P[i]), 1 / len(sub(p, P[i]))));
  const pieces: Path[] = [];
  let from = P[0];
  for (let i = 1; i < P.length - 1; i++) {
    const a = sub(P[i], scl(dirs[i - 1], blend));
    const b = add(P[i], scl(dirs[i], blend));
    pieces.push(straight(from, a), corner(a, P[i], b));
    from = b;
  }
  pieces.push(straight(from, P[P.length - 1]));
  path = chain(pieces);
  paths.set(r, path);
  return path;
}

// --- Voyage d'un tableau --------------------------------------------------------------

/**
 * Repère orthonormé du voyage, en espace monde (uniforme uTravelFrame) : celui
 * du parcours, ou pour un voyage droit l'axe dans le sens de la marche, puis la
 * droite et le haut (axe vertical : droite = x). Sans voyage : droit devant.
 * Une hélice s'enroule dans le plan des deux derniers axes ; un effet y aligne
 * ses couloirs : une seule source pour les deux.
 */
export function travelFrame(s: SectionDef): [Vec3, Vec3, Vec3] {
  if (s.route) return s.route.frame;
  const l = s.travel ? len(s.travel) : 0;
  const a: Vec3 = l > 1e-6 ? scl(s.travel!, 1 / l) : [0, 0, -1];
  // a × (0, 1, 0) ; près de la verticale, x rendu perpendiculaire à a (Gram–Schmidt).
  const side0: Vec3 = Math.abs(a[1]) > 0.99 ? [1 - a[0] * a[0], -a[0] * a[1], -a[0] * a[2]] : [-a[2], 0, a[0]];
  const side = scl(side0, 1 / len(side0));
  return [a, side, cross(side, a)];
}

/** Du repère du voyage vers l'espace monde. */
function toWorld(frame: [Vec3, Vec3, Vec3], v: Vec3): Vec3 {
  return add(add(scl(frame[0], v[0]), scl(frame[1], v[1])), scl(frame[2], v[2]));
}

/**
 * Chemin parcouru dans un tableau depuis son début, en mètres, en espace monde.
 * Position exacte à tout instant : pause et saut dans le temps ne font jamais
 * sauter le spectateur.
 */
export function travelOf(s: SectionDef & { start: number }, t: number): Vec3 {
  const k = cruiseSeconds(s.duration, t - s.start) / cruiseSeconds(s.duration, s.duration); // 0 → 1
  if (s.route) {
    const path = routePath(s.route);
    return toWorld(s.route.frame, sub(path.at(k * path.length), s.route.points[0]));
  }
  if (!s.travel) return [0, 0, 0];
  const dist = cruiseSeconds(s.duration, t - s.start);
  const out = scl(s.travel, dist);
  if (!s.spiral) return out;

  const [, u, w] = travelFrame(s);
  // Rayon en arche (sinus) : lisse partout. Un rayon qui monte puis se stabilise
  // freine sa montée d'une poussée vers l'axe, qui s'ajoute à celle du virage.
  const rho = s.spiral.radius * Math.sin(Math.PI * k);
  const phi = 2 * Math.PI * s.spiral.turns * k;
  return add(out, add(scl(u, rho * Math.cos(phi)), scl(w, rho * Math.sin(phi))));
}

/**
 * Ancre du voyage, depuis l'origine du tableau (uniforme uTravelAnchor) : un
 * effet y place un lieu. Origine du repère d'un parcours ; arrivée d'un voyage droit.
 */
export function travelAnchorOf(s: SectionDef & { start: number }): Vec3 {
  if (s.route) return toWorld(s.route.frame, scl(s.route.points[0], -1));
  return travelOf(s, s.start + s.duration);
}

/** Position dans le repère du parcours (mètres depuis l'ancre) à l'instant t, pour les outils. */
export function routePointAt(s: SectionDef & { start: number; route: Route }, t: number): Vec3 {
  const k = cruiseSeconds(s.duration, t - s.start) / cruiseSeconds(s.duration, s.duration);
  const path = routePath(s.route);
  return path.at(k * path.length);
}

/**
 * Vitesse (m/s), accélération (m/s²) et virage apparent (°/s) maximaux de la
 * trajectoire réelle, mesurés pas à pas. Le virage n'est mesuré qu'au-dessus de
 * 0,1 m/s : plus lentement, le défilement est trop faible pour qu'il se voie.
 */
export function travelPeaks(s: SectionDef): { speed: number; accel: number; turn: number } {
  const sec = { ...s, start: 0 };
  const dt = 0.05;
  let speed = 0;
  let accel = 0;
  let turn = 0;
  for (let t = dt; t < s.duration; t += dt) {
    const [p0, p1, p2] = [travelOf(sec, t - dt), travelOf(sec, t), travelOf(sec, t + dt)];
    const v = scl(sub(p2, p0), 1 / (2 * dt));
    const a = scl(add(sub(p2, scl(p1, 2)), p0), 1 / (dt * dt));
    const vl = len(v);
    speed = Math.max(speed, vl);
    accel = Math.max(accel, len(a));
    // |v × a| / |v|² : vitesse de rotation de la direction du déplacement.
    if (vl > 0.1) turn = Math.max(turn, ((len(cross(v, a)) / (vl * vl)) * 180) / Math.PI);
  }
  return { speed, accel, turn };
}

// Les règles de confort sont vérifiées au chargement, sur la trajectoire réelle.
for (const d of DEFS) {
  if (d.route) {
    const [x, y, z] = d.route.frame;
    const off = Math.max(Math.abs(dot(x, y)), Math.abs(dot(y, z)), Math.abs(dot(z, x)));
    const norm = Math.max(...[x, y, z].map((v) => Math.abs(len(v) - 1)));
    if (off > 1e-9 || norm > 1e-9) throw new Error(`Tableau « ${d.id} » : repère du parcours non orthonormé`);
    const P = d.route.points;
    for (let i = 1; i < P.length; i++) {
      const corners = (i > 1 ? 1 : 0) + (i < P.length - 1 ? 1 : 0); // coins arrondis à ses bouts
      if (len(sub(P[i], P[i - 1])) < corners * d.route.blend) {
        throw new Error(`Tableau « ${d.id} » : segment ${i} trop court pour arrondir ses coins`);
      }
    }
  }
  const { speed, accel, turn } = travelPeaks(d);
  const { maxAccel, maxTurn } = d.route ? TRAVEL_LIMITS.route : TRAVEL_LIMITS.travel;
  if (speed > TRAVEL_LIMITS.maxSpeed) {
    throw new Error(`Tableau « ${d.id} » : voyage à ${speed.toFixed(3)} m/s, plafond ${TRAVEL_LIMITS.maxSpeed} m/s`);
  }
  if (accel > maxAccel) {
    throw new Error(`Tableau « ${d.id} » : accélération ${accel.toFixed(3)} m/s², plafond ${maxAccel} m/s²`);
  }
  if (turn > maxTurn) {
    throw new Error(`Tableau « ${d.id} » : virage apparent ${turn.toFixed(1)} °/s, plafond ${maxTurn} °/s`);
  }
}
