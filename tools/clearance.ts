// Dégagement le long des voyages dans la géode : le spectateur doit rester loin
// de toute matière, sinon sa bulle (CLEAR_RADIUS) découpe le cristal sous ses yeux.
//
//   npm run check:clearance
//
// Copie en JavaScript du champ de src/effects/geode.glsl (sponge, répétition
// miroir, repère du voyage). SIZE, LEVELS et CLEAR_RADIUS sont lus dans le
// shader ; le reste (replis, torsion, épaississement par les graves) doit être
// tenu à jour à la main si le shader change. Torsion de l'instant réel, graves
// au maximum (cristaux les plus épais).
//
// À relancer après tout changement de parcours, de `cell`, de `twist`, de durée
// d'un tableau qui utilise la géode, ou du champ de la géode.

import { readFileSync } from 'node:fs';
import { sections, travelAnchorOf, travelFrame, travelOf } from '../src/score.ts';

type Vec3 = [number, number, number];

const glsl = readFileSync(new URL('../src/effects/geode.glsl', import.meta.url), 'utf8');
const constant = (name: string) => {
  const m = glsl.match(new RegExp(`const (?:float|int) ${name} = ([\\d.]+)`));
  if (!m) throw new Error(`geode.glsl : constante ${name} introuvable`);
  return Number(m[1]);
};
const SIZE = constant('SIZE');
const LEVELS = constant('LEVELS');
const CLEAR_RADIUS = constant('CLEAR_RADIUS');
/** Marge exigée au-delà de la bulle : la tête peut se pencher d'autant. */
const HEAD_MARGIN = 0.5;
const MAX_BASS = 1;

type Mat3 = number[][];
const mul = (M: Mat3, v: Vec3): Vec3 => [0, 1, 2].map((i) => M[i][0] * v[0] + M[i][1] * v[1] + M[i][2] * v[2]) as Vec3;

// rotXY de geode.glsl : rotation autour de x, puis de y.
function rotXY(ax: number, ay: number): Mat3 {
  const [cx, sx, cy, sy] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay)];
  const Rx = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]];
  const Ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => Rx[i][0] * Ry[0][j] + Rx[i][1] * Ry[1][j] + Rx[i][2] * Ry[2][j]));
}

// setup() de geode.glsl : torsion à l'instant uTime.
const twistAt = (time: number, twist: number) =>
  rotXY(twist * (0.8 + 0.2 * Math.sin(0.021 * time)), 0.5 * twist * (0.7 + 0.3 * Math.cos(0.017 * time)));

// sponge() de geode.glsl, en unités du cube.
function sponge(q: Vec3, T: Mat3): number {
  let s = 1;
  for (let i = 0; i < LEVELS; i++) {
    let [x, y, z] = q.map(Math.abs);
    [x, y] = [Math.max(x, y), Math.min(x, y)];
    [x, z] = [Math.max(x, z), Math.min(x, z)];
    [y, z] = [Math.max(y, z), Math.min(y, z)];
    q = mul(T, [x, y, z]);
    q = [3 * q[0] - 2, 3 * q[1] - 2, 1 - Math.abs(3 * q[2] - 1)];
    s *= 3;
  }
  const b = q.map((v) => Math.abs(v) - (1 + 0.12 * MAX_BASS));
  return (Math.hypot(...b.map((v) => Math.max(v, 0))) + Math.min(Math.max(...b), 0)) / s;
}

// Répétition miroir de map() : demi-période h, en unités du cube.
const fold = (x: number, h: number) => Math.abs((((x - h) % (4 * h)) + 4 * h) % (4 * h) - 2 * h) - h;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

let failed = false;
for (const s of sections) {
  if (s.effect !== 'geode') continue;
  const cell = s.params?.cell ?? 30;
  const twist = s.params?.twist ?? 0.35;
  const speed = s.params?.speed ?? 1;
  const anchor = travelAnchorOf(s);
  const frame = travelFrame(s);
  const h = cell / (2 * SIZE);
  const field = (p: Vec3, t: number) => {
    const rel = p.map((c, i) => c - anchor[i]) as Vec3;
    const q = frame.map((axis) => fold(dot(rel, axis) / SIZE, h)) as Vec3;
    return sponge(q, twistAt(t * speed, twist)) * SIZE;
  };

  const need = CLEAR_RADIUS + HEAD_MARGIN;
  const worst = { voyage: { d: Infinity, t: 0 }, still: { d: Infinity, t: 0 } };
  for (let t = s.start; t <= s.end; t += 0.05) {
    const moving = field(travelOf(s, t), t);
    if (moving < worst.voyage.d) worst.voyage = { d: moving, t };
    const still = field([0, 0, 0], t); // ?still : le spectateur reste au départ
    if (still < worst.still.d) worst.still = { d: still, t };
  }
  for (const [mode, w] of Object.entries(worst)) {
    const ok = w.d >= need;
    failed ||= !ok;
    console.log(
      `${ok ? '✔' : '✖'} « ${s.id} » (${mode}) : matière à ≥ ${w.d.toFixed(2)} m (au plus près à ${w.t.toFixed(1)} s), ` +
        `exigé ${need.toFixed(1)} m (bulle ${CLEAR_RADIUS} m + tête ${HEAD_MARGIN} m)`,
    );
  }

  // Débord : le cristal tordu ne doit pas atteindre les plans de miroir, au milieu
  // du vide (sinon il y serait tranché net, et un cube voisin pourrait être plus
  // proche que le sien).
  let spill = { d: Infinity, t: 0 };
  for (let t = s.start; t <= s.end; t += 2) {
    const T = twistAt(t * speed, twist);
    for (let a = -h; a <= h; a += 0.02) {
      for (let b = -h; b <= h; b += 0.02) {
        const d = Math.min(sponge([h, a, b], T), sponge([a, h, b], T), sponge([a, b, h], T)) * SIZE;
        if (d < spill.d) spill = { d, t };
      }
    }
  }
  const ok = spill.d > 0.5;
  failed ||= !ok;
  console.log(
    `${ok ? '✔' : '✖'} « ${s.id} » : cristal à ≥ ${spill.d.toFixed(2)} m des plans de miroir ` +
      `(au plus près à ${spill.t.toFixed(0)} s), exigé 0,5 m`,
  );
}
if (failed) throw new Error('Dégagement insuffisant : la bulle découperait la matière.');
