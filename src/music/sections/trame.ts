// « trame » : la traversée de l'archipel de géodes (tableau de 120 s).
//
// Le voyage (parcours du tableau dans src/score.ts) : trois plongées dans des
// cubes de cristal, séparées par le vide. On descend vers A, on y vire au plus
// bas et l'on remonte ; on monte vers B, on y vire au plus haut et l'on
// redescend ; on descend vers C, on y vire au plus bas et l'on remonte vers la
// sortie. La musique suit deux axes indépendants :
//
// - L'harmonie avance aux virages (au cœur des cubes) et au milieu de chaque
//   vide : basse ré – fa – sol – si♭ – la – ré, une étape toutes les ~18 s.
//   Au-dessus, une pédale ré–la (la « trame ») et trois voix de nappe menées
//   pas à pas. Le si naturel des montées devient si bémol à la crête de B, et
//   redevient naturel au dernier virage (retour au ré dorien de l'ouverture).
//   Chaque virage : la basse se dérobe un instant puis revient sur la nouvelle
//   fondamentale, la figure de cristal se suspend, deux cloches à attaque lente
//   (bols) et un souffle qui glisse dans le sens du virage (en haut pour une
//   remontée, en bas pour la crête).
// - Les parois changent le timbre. Dehors : souffles larges, cloches
//   lointaines, nappe qui respire. Dedans : figure de cristal proche et dense,
//   échos, résonance accordée, nappe plus sombre et stable. Les fondus sont
//   croisés sur plusieurs secondes : le niveau ne saute pas aux parois.
//
// Les trois plongées progressent : A découverte (verre, un seul changement de
// voix au virage), B sommet et tension (figure plus dense, plus brillante, deux
// voix tombent à la crête), C la plus sombre et la plus dense, puis résolution
// sur ré (les trois voix montent) et annonce de la figure de « rosace ».

import type { SourceId } from '../space';
import { between, pick } from '../theory';
import type { MusicSection, NoteEvent } from '../types';

/** Durée pour laquelle la chronologie a été relevée sur le parcours. */
const REF = 120;
/** Plongées, en secondes depuis le début du tableau : entrée, virage au carrefour central, sortie. */
const CUBES_REF: ReadonlyArray<readonly [number, number, number]> = [
  [11.6, 23.4, 35.1],
  [48.3, 60.0, 71.8],
  [85.0, 96.8, 108.5],
];

interface Cube {
  in: number;
  turn: number;
  out: number;
}

type Curve = Array<[number, number]>;

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Courbe [temps dans la note, valeur] qui suit f (temps du tableau) pendant `span` secondes. */
function follow(t0: number, span: number, f: (t: number) => number, step = 1): Curve {
  const pts: Curve = [];
  for (let x = 0; x < span; x += step) pts.push([x, Math.round(f(t0 + x))]);
  pts.push([span, Math.round(f(t0 + span))]);
  return pts;
}

/** Les plongées : harmonie avant et après le virage, et caractère de la figure de cristal. */
interface Plunge {
  /** Le virage remonte (A, C) ou redescend (B). */
  up: boolean;
  /** Notes de la figure avant et après le virage (graves → aiguës). */
  before: string[];
  after: string[];
  /** Écart le plus court entre deux notes de la figure, près du virage (s). */
  minGap: number;
  /** Vélocité : base, plus ce qu'ajoute l'approche du virage. */
  vel: [number, number];
  /** Rapport FM avant / après le virage : 2 = verre, 3 = plus brillant, 3,5 = cloche sombre. */
  ratio: [number, number];
  decay: [number, number];
  echo: [number, number];
  /** Bols du virage (nouvelle fondamentale, puis sa quinte). */
  bowls: [string, string];
  /** Résonance accordée du cube, avant / après le virage (elle passe du bas au haut, ou l'inverse). */
  hum: [string, string];
}

const PLUNGES: Plunge[] = [
  {
    // A : découverte. Ré dorien qui descend, fa lydien qui remonte.
    up: true,
    before: ['A4', 'C5', 'D5', 'E5', 'F5', 'A5'],
    after: ['F4', 'A4', 'C5', 'E5', 'G5', 'A5'],
    minGap: 0.95,
    vel: [0.075, 0.075],
    ratio: [2, 2],
    decay: [4.5, 4.5],
    echo: [0.4, 0.4],
    bowls: ['F4', 'C5'],
    hum: ['D4', 'C5'],
  },
  {
    // B : sommet. Sol (si naturel) qui monte, si♭ lydien qui retombe après la crête.
    up: false,
    before: ['G4', 'B4', 'D5', 'E5', 'G5', 'A5', 'B5'],
    after: ['F4', 'A4', 'Bb4', 'D5', 'E5', 'F5', 'A5'],
    minGap: 0.75,
    vel: [0.075, 0.085],
    ratio: [3, 3],
    decay: [4, 4],
    echo: [0.5, 0.45],
    bowls: ['Bb3', 'F4'],
    hum: ['D5', 'F4'],
  },
  {
    // C : la plus profonde. La phrygien, grave et serré, puis ré dorien qui remonte.
    up: true,
    before: ['E4', 'F4', 'A4', 'Bb4', 'C5', 'E5'],
    after: ['A4', 'B4', 'D5', 'E5', 'G5', 'A5'],
    minGap: 0.65,
    vel: [0.075, 0.08],
    ratio: [3.5, 2],
    decay: [3.5, 5],
    echo: [0.55, 0.4],
    bowls: ['D4', 'A4'],
    hum: ['E4', 'A4'],
  },
];

const SWARM: SourceId[] = ['essaim-a', 'essaim-b', 'essaim-c'];
const WIND: SourceId[] = ['halo-a', 'loin', 'halo-b'];

export const trame: MusicSection = {
  title: 'Archipel : dehors souffles et nappe qui respire, dedans cristal en écho ; chaque virage tourne l’harmonie (ré, fa, sol, si♭, la, ré)',
  compose({ duration: d, rng }) {
    const notes: NoteEvent[] = [];
    const k = d / REF;
    const cubes: Cube[] = CUBES_REF.map(([a, t, b]) => ({ in: a * k, turn: t * k, out: b * k }));
    const [A, B, C] = cubes;
    /** Milieux des deux vides intérieurs : la basse y glisse d'un degré. */
    const m1 = (A.out + B.in) / 2;
    const m2 = (B.out + C.in) / 2;
    const voids: Array<[number, number]> = [
      [0, A.in],
      [A.out, B.in],
      [B.out, C.in],
      [C.out, d],
    ];

    // --- Fonctions du voyage -------------------------------------------------------------

    /** Hauteur relative du spectateur : 0 au départ et à l'arrivée, −1 au fond de A et C, +1 au sommet de B. */
    const keys: Array<[number, number]> = [[0, 0], [A.turn, -1], [B.turn, 1], [C.turn, -1], [d, 0]];
    const height = (t: number) => {
      for (let i = 1; i < keys.length; i++) {
        const [t1, y1] = keys[i];
        if (t <= t1) {
          const [t0, y0] = keys[i - 1];
          return y0 + (y1 - y0) * smooth(t0, t1, t);
        }
      }
      return 0;
    };
    /** 1 dans un cube, 0 dans le vide, fondu sur 4 s autour de chaque paroi. */
    const inside = (t: number) =>
      Math.max(...cubes.map((c) => smooth(c.in - 2, c.in + 2, t) * (1 - smooth(c.out - 2, c.out + 2, t))));

    /** Nappe : plus claire en haut ; dehors elle respire (cycle de 9 s), dedans plus sombre et stable. */
    const padCut = (t: number) => {
      const w = inside(t);
      const breath = 1 + 0.22 * Math.sin((2 * Math.PI * t) / 9);
      return 1250 * 2 ** (0.5 * height(t)) * (w * 0.8 + (1 - w) * breath);
    };
    /** Pédale : s'assombrit au fond des cubes, s'ouvre au sommet. */
    const pedalCut = (t: number) => 650 * 2 ** (0.6 * height(t));

    /** Harmonie en cours : fondamentale de la basse. */
    const region = (t: number) =>
      t < A.turn ? 'D' : t < m1 ? 'F' : t < B.turn ? 'G' : t < m2 ? 'Bb' : t < C.turn ? 'A' : 'D';
    const AIR_NOTES: Record<string, string[]> = {
      D: ['A4', 'D5'],
      F: ['A4', 'C5'],
      G: ['B4', 'D5'],
      Bb: ['F4', 'D5'],
      A: ['A4', 'C5'],
    };
    const FAR_BELLS: Record<string, string[]> = {
      D: ['D5', 'E5', 'A5', 'C6'],
      F: ['C5', 'E5', 'G5', 'A5'],
      G: ['D5', 'G5', 'A5', 'B5'],
      Bb: ['D5', 'F5', 'A5', 'C6'],
      A: ['C5', 'E5', 'G5', 'A5'],
    };

    // --- Pédale ré–la (la trame) et bourdons graves -----------------------------------------
    // Les bourdons ré3 et la3 de l'ouverture s'éteignent pendant les premières
    // secondes : la pédale n'entre qu'à 6–7 s, en 12 s, et ne les croise qu'à
    // −30 dB (deux ré3 désaccordés à niveau voisin battraient).
    const pedal = (note: string, source: SourceId, t: number, end: number, vel: number, release = 10) => {
      const p = { attack: 12, release, bright: 0.25 };
      notes.push({
        inst: 'drone', layer: 'bourdon', t, dur: end - t, note, vel, source,
        p: { ...p, cutoff: follow(t, end - t + p.release, pedalCut) },
      });
    };
    pedal('D3', 'halo-a', 6, d - 5, 0.15, 8); // ré3 de « rosace » à 120 s : presque éteint d'ici là
    pedal('A3', 'halo-b', 7, d, 0.105); // la3 et mi4 tiennent jusqu'à « rosace », qui n'a ni l'un ni l'autre

    // Bourdons graves, sous la pédale, là où la basse est basse ou sombre.
    const low = (note: string, t: number, end: number, vel: number, attack: number, release: number) =>
      notes.push({
        inst: 'drone', layer: 'bourdon', t, dur: end - t, note, vel, source: 'sol',
        p: { attack, release, bright: 0.15, cutoff: 450 },
      });
    low('A2', 0, A.turn - 3.4, 0.17, 4, 8); // le sol du vide, comme dans « rosace »
    low('F2', B.turn + 1, m2 + 1.5, 0.12, 8, 7); // quinte de si♭, tient pendant le relais si♭ → la
    low('A2', m2 - 2, d - 4, 0.12, 8, 8); // la, puis quinte de ré ; éteint avant le la2 de « rosace » (122 s)

    // --- Basse : une étape à chaque virage et au milieu de chaque vide ----------------------
    // Fondu enchaîné court : l'ancienne note est presque éteinte quand la
    // nouvelle monte (deux graves voisins à niveau égal battent), d'où un bref
    // allègement du grave à chaque étape.
    // La deuxième harmonique de ré2 et de la1 tombe sur la pédale ré3 et le
    // bourdon la2, dont la hauteur dérive : gardée faible, sinon ondulation lente.
    const BASS: Array<[string, number, number, number]> = [
      // note, instant du changement, vélocité, deuxième harmonique
      ['D2', 0, 0.26, 0.2],
      ['F2', A.turn, 0.23, 0.3],
      ['G2', m1, 0.22, 0.3],
      ['Bb1', B.turn, 0.29, 0.4],
      ['A1', m2, 0.29, 0.15],
      ['D2', C.turn, 0.26, 0.2],
    ];
    BASS.forEach(([note, at, vel, harm], i) => {
      const next = BASS[i + 1];
      // Si♭ → la : un demi-ton (3 Hz d'écart), on attend davantage que l'ancien se taise.
      const semitone = next?.[0] === 'A1';
      // Le premier ré2 relaie celui de l'ouverture (même hauteur) : ils se
      // croisent vers 2,3 s, à −10 dB. Selon leur phase (quelconque après un saut
      // ou l'entrée en VR), le grave peut s'y creuser un instant, sans clic ni
      // battement ; attendre davantage creuse plus longtemps tout le volume.
      // Le dernier s'éteint avant le ré2 de « rosace ».
      const start = i === 0 ? 0.5 : BASS[i - 1][0] === 'Bb1' ? at - 0.3 : at - 0.8;
      const end = next ? next[1] - (semitone ? 1.5 : 1) : d - 4;
      notes.push({
        inst: 'sub', layer: 'grave', t: start, dur: end - start, note, vel,
        p: { attack: i === 0 ? 5 : 3.5, release: next ? (semitone ? 2.5 : 3) : 4.5, harm },
      });
    });

    // --- Nappe : trois voix menées au-dessus de la pédale ----------------------------------
    // Chaque voix : [note, instant où elle prend le relais]. La nouvelle note
    // monte en 6 s à partir de 4 s avant, l'ancienne s'éteint en 6 s à partir
    // de 1 s avant : le changement culmine sur l'instant donné.
    const voice = (source: SourceId, vel: number, steps: Array<[string, number]>, end: number, release: number) => {
      steps.forEach(([note, at], i) => {
        const next = steps[i + 1];
        const start = i === 0 ? at : at - 4;
        const stop = next ? next[1] - 1 : end;
        const attack = i === 0 ? 4 : 6;
        const rel = next ? 6 : release;
        const dur = stop - start;
        notes.push({
          inst: 'pad', layer: 'nappe', t: start, dur, note, vel, source, wet: 0.5,
          p: { attack, release: rel, bright: 0.5, cutoff: follow(start, Math.max(attack, dur) + rel, padCut) },
        });
      });
    };
    // Accords : mi sol do (ré) → mi la do (fa) → sol si mi (sol) → fa si♭ mi (si♭)
    // → fa si♭ do (la) → sol si ré (ré) → mi seul, avec la pédale, vers « rosace ».
    // Fa3 : tierce de ré mineur sous la descente vers A, pendant que l'ouverture
    // s'éteint. Éteint avant le fa2 de la basse (son octave battrait avec lui).
    voice('sol', 0.08, [['F3', 0.5]], A.turn - 1, 6);
    voice('halo-a', 0.1, [['E4', 0.5], ['G4', m1 - 2.8], ['F4', B.turn + 1.5], ['G4', C.turn + 1.5], ['E4', C.out]], d, 10);
    voice('halo-b', 0.095, [['G4', 1.5], ['A4', A.turn], ['B4', m1 + 2.8], ['Bb4', B.turn], ['B4', C.turn]], d - 5, 8);
    voice('zenith', 0.075, [['C5', 2.5], ['E5', m1], ['C5', m2], ['D5', C.turn - 1.5]], d - 4, 8);

    // --- Dehors : souffles larges et cloches lointaines ----------------------------------
    voids.forEach(([a, b], v) => {
      const last = v === voids.length - 1;
      // Les souffles commencent avant la sortie du cube et s'éteignent dans le suivant.
      let w = 0;
      for (let t = a === 0 ? 0.5 : a - 3; t < (last ? d - 7 : b - 4); t += between(rng, 4.5, 6), w++) {
        notes.push({
          inst: 'air', layer: 'souffle', t, dur: 1.5, note: pick(rng, AIR_NOTES[region(t)]),
          vel: between(rng, 0.25, 0.3), source: WIND[(v + w) % WIND.length],
          p: { attack: 3.5, release: 5, q: between(rng, 1.8, 2.6), glide: [[0, 0.85], [3.5, 1.12], [10, 0.92]] },
        });
      }
      if (last) return;
      for (let t = a + (a === 0 ? 3 : 1.5); t < b - 2; t += between(rng, 4.5, 6.5)) {
        notes.push({
          inst: 'bell', layer: 'cloches', t, note: pick(rng, FAR_BELLS[region(t)]), vel: between(rng, 0.08, 0.1),
          source: 'loin', wet: 0.8, echo: 0.1, p: { decay: 9 },
        });
      }
    });
    // Un dernier souffle traverse la jointure avec « rosace ».
    notes.push({
      inst: 'air', layer: 'souffle', t: d - 6, dur: 3, note: 'A4', vel: 0.24, source: 'loin',
      p: { attack: 4, release: 7, q: 2.2, glide: [[0, 0.9], [14, 1.1]] },
    });
    // Dernier vide : la figure de « rosace » s'annonce, au loin.
    ['D5', 'A4', 'F5'].forEach((note, i) => {
      notes.push({
        inst: 'bell', layer: 'cloches', t: C.out + 1 + i * 2.4, note, vel: 0.07,
        source: 'loin', wet: 0.8, echo: 0.2, p: { decay: 8 },
      });
    });

    // --- Dedans : figure de cristal, résonance accordée, virage ----------------------------
    PLUNGES.forEach((P, c) => {
      const { in: a, turn: T, out: b } = cubes[c];
      const half = Math.max(T - a, b - T);
      const turnSource: SourceId = P.up ? 'zenith' : 'sol';

      // Résonance du cube : un souffle étroit, accordé. Elle passe du bas vers
      // le haut au virage d'une remontée, du haut vers le bas à la crête.
      const hum = (note: string, t0: number, t1: number, source: SourceId) =>
        notes.push({
          inst: 'air', layer: 'cristal', t: t0, dur: t1 - t0, note, vel: 0.18, source,
          p: { attack: 5, release: 5, q: 6 },
        });
      hum(P.hum[0], a - 3, T - 1, P.up ? 'sol' : 'zenith');
      hum(P.hum[1], T - 2, b - 1.5, P.up ? 'zenith' : 'sol');

      // Virage : deux bols (cloches à attaque lente) et un souffle qui glisse
      // vers le haut (remontée) ou vers le bas (crête).
      P.bowls.forEach((note, i) =>
        notes.push({
          inst: 'bell', layer: 'cloches', t: T - 1.8 + i * 1.8, note, vel: i === 0 ? 0.11 : 0.08,
          source: turnSource, wet: 0.6, echo: 0.2,
          p: { attack: 2.2, decay: 12, ratio: 2, index: 0.5, shine: 3, cutoff: 2500 },
        }),
      );
      const glide: Curve = P.up ? [[0, 0.7], [5, 1], [12, 1.45]] : [[0, 1.45], [5, 1], [12, 0.7]];
      notes.push({
        inst: 'air', layer: 'souffle', t: T - 6, dur: 4, note: 'A4', vel: 0.2, source: turnSource,
        p: { attack: 5, release: 7, q: 2.2, glide },
      });

      // Figure de cristal : elle descend quand on descend, monte quand on monte,
      // se densifie vers le carrefour, s'y suspend un instant, puis s'éclaircit.
      let t = a - 1.5;
      let n = 0;
      let phase = -1;
      let i = 0;
      while (t < b + 1) {
        const after = t >= T ? 1 : 0;
        const set = after ? P.after : P.before;
        const dir = (after ? 1 : -1) * (P.up ? 1 : -1);
        if (after !== phase) {
          phase = after;
          i = dir > 0 ? 0 : set.length - 1;
        }
        // Au carrefour, la figure s'espace (suspension) sans presque baisser de
        // niveau : son retour ne fait pas d'attaque après un creux.
        const near = Math.cos((Math.PI / 2) * clamp(Math.abs(t - T) / half)) ** 2;
        const notch = Math.exp(-(((t - T) / 2) ** 2));
        const density = near * (1 - 0.5 * notch);
        notes.push({
          inst: 'bell', layer: 'cristal', t, note: set[i],
          vel: (P.vel[0] + P.vel[1] * near * (1 - 0.2 * notch)) * between(rng, 0.8, 1.1),
          source: SWARM[n % SWARM.length], wet: 0.35, echo: P.echo[after],
          p: { ratio: P.ratio[after], decay: P.decay[after], index: 0.7, shine: 0.6, cutoff: 4000 },
        });
        i = (((i + dir * pick(rng, [1, 1, 2])) % set.length) + set.length) % set.length;
        n++;
        t += lerp(2.7, P.minGap, density) * between(rng, 0.85, 1.15);
      }
    });

    return notes;
  },
};
