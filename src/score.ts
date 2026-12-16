// La partition : la suite des tableaux, calée sur le temps de la pièce.
//
// Les transitions passent par la brume : le tableau sortant s'y dissout, puis
// le suivant en émerge. Un seul effet raymarché est donc rendu à la fois (pas
// de double coût pendant un fondu) et la luminosité ne varie jamais vite.

import type { EffectId } from './effects';
import type { MusicId } from './music/sections';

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
   * Voyage : vitesse de croisière du spectateur dans ce tableau, en m/s, axes du
   * monde (x droite, y haut, −z devant au démarrage). Voir TRAVEL_LIMITS.
   */
  travel?: [number, number, number];
}

/**
 * Règles de confort du voyage, vérifiées au chargement. Le mal des transports
 * vient surtout des accélérations et des rotations, pas de la vitesse constante.
 */
export const TRAVEL_LIMITS = {
  /** Vitesse de croisière maximale, en m/s. */
  maxSpeed: 0.8,
  /** Durée de la mise en route et de l'arrêt, en s (accélération ≤ 1,5 × vitesse / RAMP). */
  ramp: 10,
} as const;

export interface Section extends SectionDef {
  index: number;
  start: number;
  end: number;
}

// EN CHANTIER (étape 4) : « trame » porte désormais la géode ; « rosace » reste
// une variation provisoire du gyroïde, à remplacer par un vrai tableau.
// Voyages provisoires : montée le long de l'axe du mandala, puis avancée. La
// géode est une salle close de ~13 m : elle reste immobile tant qu'elle n'a pas
// été repensée pour qu'on la traverse.
const DEFS: SectionDef[] = [
  { id: 'ouverture', duration: 40, effect: 'gyroid', music: 'ouverture', mist: 12, params: { fold: 6, hue: 0.0 }, travel: [0, 0.3, 0] },
  { id: 'trame', duration: 40, effect: 'geode', music: 'trame', mist: 10, params: { twist: 0.35, hue: 0.0 } },
  { id: 'rosace', duration: 40, effect: 'gyroid', music: 'rosace', mist: 10, params: { fold: 9, hue: 0.62, speed: 0.7 }, travel: [0, 0, -0.4] },
];

for (const d of DEFS) {
  const speed = Math.hypot(...(d.travel ?? [0, 0, 0]));
  if (speed > TRAVEL_LIMITS.maxSpeed) {
    throw new Error(`Tableau « ${d.id} » : voyage à ${speed.toFixed(2)} m/s, plafond ${TRAVEL_LIMITS.maxSpeed} m/s`);
  }
}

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
 * Chemin parcouru dans un tableau depuis son début, en mètres. La vitesse monte
 * en douceur (smoothstep) pendant TRAVEL_LIMITS.ramp secondes, reste constante,
 * puis redescend à zéro avant la fin : position exacte à tout instant, donc
 * pause et saut dans le temps ne font jamais sauter le spectateur.
 */
export function travelOf(s: Section, t: number): [number, number, number] {
  if (!s.travel) return [0, 0, 0];
  const D = s.duration;
  const R = Math.min(TRAVEL_LIMITS.ramp, D / 2);
  const tau = Math.min(D, Math.max(0, t - s.start));
  // Intégrale de smoothstep(u / R) entre 0 et k·R.
  const ramp = (k: number) => R * (k * k * k - (k * k * k * k) / 2);
  let dist: number;
  if (tau < R) dist = ramp(tau / R);
  else if (tau < D - R) dist = R / 2 + (tau - R);
  else dist = R / 2 + (D - 2 * R) + (R / 2 - ramp((D - tau) / R));
  return [s.travel[0] * dist, s.travel[1] * dist, s.travel[2] * dist];
}
