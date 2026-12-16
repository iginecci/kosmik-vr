// Les sources spatiales : des points du monde d'où sortent les sons, chacun
// porté par un panoramique HRTF. Leur nombre est borné (coût processeur), quel
// que soit le nombre de notes : les notes choisissent une source, elles n'en
// créent pas.
//
// Coordonnées en mètres, relatives à la tête au démarrage (uCenter) :
// x à droite, y vers le haut (0 = hauteur des yeux), −z devant.
// Toutes restent hors de la bulle de 1,3 m et bougent lentement (< 6 °/s).

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

type Path = (t: number) => Vec3;

/** Orbite horizontale. Période en secondes, négative = sens inverse. */
function orbit(radius: number, height: number, period: number, phase = 0): Path {
  return (t) => {
    const a = phase + (2 * Math.PI * t) / period;
    return { x: radius * Math.sin(a), y: height, z: -radius * Math.cos(a) };
  };
}

/** Errance lente (somme de sinus) autour du spectateur. */
function wander(seed: number, radius: number, height: number): Path {
  const p = seed * 2.399;
  return (t) => {
    const a = p + 0.045 * t + 0.7 * Math.sin(0.029 * t + p);
    const r = radius + 0.8 * Math.sin(0.041 * t + 2 * p);
    return { x: r * Math.sin(a), y: height + Math.sin(0.023 * t + 3 * p), z: -r * Math.cos(a) };
  };
}

export const SOURCES = {
  'halo-a': orbit(3.5, 0.6, 90, 0),
  'halo-b': orbit(3.5, 0.6, -110, Math.PI),
  sol: orbit(2.6, -1.0, 150, Math.PI / 2),
  zenith: orbit(0.9, 3.2, 70),
  'essaim-a': wander(1, 3.2, 0.8),
  'essaim-b': wander(2, 3.8, 0.4),
  'essaim-c': wander(3, 2.8, 1.4),
  loin: orbit(9, 1.5, -240, 1),
} satisfies Record<string, Path>;

export type SourceId = keyof typeof SOURCES;

/** Plafond de panoramiques HRTF simultanés (contrainte du plan : 8 à 12). */
export const MAX_SOURCES = 10;
