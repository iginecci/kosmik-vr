// En-tête commun à tous les effets. Placé avant le code de l'effet.
// Tout est en mètres, en espace monde.

uniform float uTime;     // temps de la partition, en secondes (× vitesse du tableau)
uniform int uSteps;      // budget d'itérations de raymarching (qualité automatique)
uniform vec3 uCenter;    // origine du tableau : la tête au démarrage
uniform vec3 uTravel;    // chemin parcouru dans ce tableau depuis son début (src/score.ts)
// Voyage prévu (fixe pendant tout le tableau, même en mode ?still) : un effet y
// ancre son décor et aligne ses espaces libres sur le trajet (src/score.ts).
uniform vec3 uTravelAnchor; // depuis uCenter : origine du repère d'un parcours, arrivée d'un voyage droit
uniform mat3 uTravelFrame;  // colonnes orthonormées : repère du parcours, ou pour un voyage droit
                            // l'axe (sens de la marche), la droite et le haut
uniform float uPresence; // 0 = tableau dissous dans la brume, 1 = net

// Le spectateur voyage : main.glsl décale déjà les rayons de uTravel, donc un
// effet décrit son monde immobile autour de uCenter. Seule la bulle vide doit
// suivre le spectateur : centrer CLEAR_RADIUS sur viewer(), pas sur uCenter.
vec3 viewer() {
  return uCenter + uTravel;
}

// Réaction à la musique (src/reactive.ts) : entre 0 et 1, lissés, à variation
// plafonnée. À utiliser pour faire respirer les formes et la lumière, jamais
// pour moduler fortement la luminosité de toute l'image.
uniform float uBass;     // graves
uniform float uEnergy;   // intensité d'ensemble
uniform float uShimmer;  // cloches et aigus

varying vec3 vRayOrigin;
varying vec3 vRayDir;

const float PI = 3.14159265359;

vec3 palette(float t) {
  return 0.5 + 0.5 * cos(6.28318 * (vec3(1.0, 0.9, 0.8) * t + vec3(0.02, 0.35, 0.62)));
}

// Fond commun : c'est lui qu'on voit quand un tableau est dans la brume, donc
// il doit être le même pour tous les effets (transitions sans couture).
vec3 background(vec3 rd) {
  return mix(vec3(0.01, 0.0, 0.03), vec3(0.05, 0.01, 0.08), 0.5 + 0.5 * rd.y);
}

// Portée de la brume, propre à chaque effet (`mistReach` dans src/effects/index.ts) :
// plus les premières surfaces d'un tableau sont loin, plus la brume s'étire, pour
// qu'il émerge et se dissolve aussi progressivement qu'un tableau proche.
#ifndef MIST_REACH
#define MIST_REACH 1.0
#endif

// Densité de la brume de transition : nulle quand le tableau est net.
float mistDensity() {
  float a = 1.0 - uPresence;
  return 1.5 * a * a / ((uPresence + 0.02) * MIST_REACH);
}

// Distance au-delà de laquelle la brume a tout effacé : inutile de marcher plus
// loin. Pendant une transition, le raymarching coûte donc moins cher.
float mistFar(float maxDist) {
  return min(maxDist, 8.0 / max(mistDensity(), 1e-4));
}
