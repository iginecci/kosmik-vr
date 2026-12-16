// Registre des effets. Un effet = un fichier GLSL qui définit
//   vec4 effect(vec3 ro, vec3 rd)
// encadré par common.glsl (uniformes, fond, brume) et main.glsl (sortie).
// Tous partagent le même shader de sommets, qui fournit les rayons de chaque œil.

import * as THREE from 'three';
import vertexShader from '../shaders/stereoRay.vert.glsl?raw';
import header from './common.glsl?raw';
import footer from './main.glsl?raw';
import geode from './geode.glsl?raw';
import gyroid from './gyroid.glsl?raw';

interface EffectDef {
  body: string;
  /** Paramètres réglables depuis la partition, avec leur valeur par défaut. `fold` → uniforme `uFold`. */
  params: Record<string, number>;
  /**
   * Portée de la brume de transition, relative au gyroïde (1, par défaut). Un
   * tableau dont les premières surfaces sont deux fois plus loin prend 2 : il
   * émerge alors de la brume aussi progressivement qu'un tableau proche.
   */
  mistReach?: number;
}

export const EFFECTS = {
  gyroid: { body: gyroid, params: { fold: 6, hue: 0 } },
  // Archipel : on émerge de la brume dans le vide, à 5,4 m des premiers cubes,
  // contre ~1,5 m de parois pour le gyroïde. `cell` : un cube tous les `cell` m.
  geode: { body: geode, params: { hue: 0, twist: 0.35, cell: 30 }, mistReach: 3.5 },
} satisfies Record<string, EffectDef>;

export type EffectId = keyof typeof EFFECTS;

/** Uniformes partagés par tous les tableaux (même objet, donc mis à jour une seule fois). */
export interface SharedUniforms {
  uSteps: { value: number };
  uCenter: { value: THREE.Vector3 };
  /** Réaction à la musique (src/reactive.ts), entre 0 et 1. */
  uBass: { value: number };
  uEnergy: { value: number };
  uShimmer: { value: number };
}

export interface EffectInstance {
  mesh: THREE.Mesh;
  /** t : temps de partition ; presence : 0 (dans la brume) à 1 (net) ; travel : chemin parcouru, en m. */
  update(t: number, presence: number, travel: readonly [number, number, number]): void;
}

// Un triangle qui couvre l'écran de chaque œil.
const fullscreen = new THREE.BufferGeometry();
fullscreen.setAttribute(
  'position',
  new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
);

const uniformName = (param: string) => `u${param[0].toUpperCase()}${param.slice(1)}`;

type Vec3 = readonly [number, number, number];

/** Voyage prévu d'un tableau (src/score.ts : travelAnchorOf, travelFrame). */
export interface TravelPlan {
  anchor: Vec3;
  frame: readonly [Vec3, Vec3, Vec3];
}

const NO_PLAN: TravelPlan = { anchor: [0, 0, 0], frame: [[0, 0, -1], [1, 0, 0], [0, 1, 0]] };

/**
 * plan : voyage prévu du tableau, transmis même en mode ?still : il place le
 * décor, pas le spectateur.
 */
export function createEffect(
  id: EffectId,
  params: Record<string, number> = {},
  shared: SharedUniforms,
  plan: TravelPlan = NO_PLAN,
): EffectInstance {
  const def: EffectDef = EFFECTS[id];
  const { speed = 1, ...rest } = params;
  const [x, y, z] = plan.frame;

  const uniforms: Record<string, { value: unknown }> = {
    uTime: { value: 0 },
    uPresence: { value: 0 },
    uTravel: { value: new THREE.Vector3() },
    uTravelAnchor: { value: new THREE.Vector3(...plan.anchor) },
    // Les trois axes en colonnes (Matrix3.set prend les lignes).
    uTravelFrame: { value: new THREE.Matrix3().set(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]) },
    ...shared,
  };
  for (const [name, value] of Object.entries(def.params)) uniforms[uniformName(name)] = { value };
  for (const [name, value] of Object.entries(rest)) {
    if (!(name in def.params)) throw new Error(`Effet « ${id} » : paramètre inconnu « ${name} »`);
    uniforms[uniformName(name)].value = value;
  }

  const mesh = new THREE.Mesh(
    fullscreen,
    new THREE.ShaderMaterial({
      defines: { MIST_REACH: (def.mistReach ?? 1).toFixed(3) },
      vertexShader,
      fragmentShader: `${header}\n${def.body}\n${footer}`,
      uniforms,
      depthTest: false,
      depthWrite: false,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;

  return {
    mesh,
    update(t, presence, travel) {
      (uniforms.uTravel.value as THREE.Vector3).set(...travel);
      // Un tableau entièrement dans la brume n'est pas rendu du tout.
      mesh.visible = presence > 0.001;
      uniforms.uTime.value = t * speed;
      uniforms.uPresence.value = presence;
    },
  };
}
