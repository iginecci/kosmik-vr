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
}

export interface Section extends SectionDef {
  index: number;
  start: number;
  end: number;
}

// EN CHANTIER (étape 4) : « trame » porte désormais la géode ; « rosace » reste
// une variation provisoire du gyroïde, à remplacer par un vrai tableau.
const DEFS: SectionDef[] = [
  { id: 'ouverture', duration: 40, effect: 'gyroid', music: 'ouverture', mist: 12, params: { fold: 6, hue: 0.0 } },
  { id: 'trame', duration: 40, effect: 'geode', music: 'trame', mist: 10, params: { twist: 0.35, hue: 0.0 } },
  { id: 'rosace', duration: 40, effect: 'gyroid', music: 'rosace', mist: 10, params: { fold: 9, hue: 0.62, speed: 0.7 } },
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
