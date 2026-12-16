// Pont son → image : trois signaux entre 0 et 1 que les effets lisent en uniformes.
//
//   uBass     les graves (notes sous 120 Hz)       → respiration des formes
//   uEnergy   l'intensité d'ensemble               → densité lumineuse
//   uShimmer  cloches et aigus                     → reflets
//
// La musique est écrite en code : on connaît chaque note d'avance. Les signaux
// sont donc calculés une fois, à partir des notes et de leurs enveloppes, et non
// en analysant le son. Conséquences : pas de retard sur la musique, le même
// résultat à chaque lecture, et ça marche en pause, après un saut, en bench ou
// tant que le son n'a pas démarré. Le muet/solo du studio ne les affecte pas.
//
// Confort : chaque signal est lissé, et sa vitesse de variation est plafonnée à
// la lecture (CAPS). Même après un saut dans la partition, l'image ne peut pas
// changer brusquement.

import { strike, swell, valueAt } from './music/envelope';
import { timeline } from './music/timeline';
import { totalDuration } from './score';

export interface Signals {
  bass: number;
  energy: number;
  shimmer: number;
}

/** Variation maximale par seconde. À 1,5/s, un aller-retour complet prend plus d'une seconde. */
export const CAPS: Signals = { bass: 0.5, energy: 0.4, shimmer: 1.5 };

/** Échantillons par seconde des signaux précalculés. */
const RATE = 20;
/** Les extinctions débordent après la fin de la partition. */
const TAIL = 20;
/** Somme des amplitudes (vélocité × enveloppe) qui amène le signal à ~63 %. */
const REF: Signals = { bass: 0.2, energy: 0.8, shimmer: 0.15 };
/** Constante de temps du lissage, en secondes. */
const SMOOTH: Signals = { bass: 0.4, energy: 1, shimmer: 0.15 };

const KEYS = ['bass', 'energy', 'shimmer'] as const;

function build(): Record<keyof Signals, Float32Array> {
  const n = Math.ceil((totalDuration + TAIL) * RATE) + 1;
  const out = { bass: new Float32Array(n), energy: new Float32Array(n), shimmer: new Float32Array(n) };

  for (const note of timeline.notes) {
    const p = note.params as { attack?: number; release?: number; decay?: number };
    // Mêmes enveloppes que les instruments (src/music/instruments.ts).
    const curve =
      note.inst === 'bell' ? strike(p.attack ?? 0.004, p.decay ?? 6) : swell(p.attack ?? 1, note.dur, p.release ?? 1);
    const high = note.inst === 'bell' || note.freq > 700;
    const low = note.freq < 120;
    const first = Math.max(0, Math.floor(note.start * RATE));
    const last = Math.min(n - 1, Math.ceil(note.end * RATE));
    for (let i = first; i <= last; i++) {
      const a = note.vel * valueAt(curve, i / RATE - note.start);
      if (a <= 0) continue;
      out.energy[i] += a;
      if (low) out.bass[i] += a;
      if (high) out.shimmer[i] += a;
    }
  }

  for (const key of KEYS) {
    const s = out[key];
    // Compression douce vers 0–1, puis lissage aller-retour (sans retard).
    for (let i = 0; i < n; i++) s[i] = 1 - Math.exp(-s[i] / REF[key]);
    const k = 1 - Math.exp(-1 / (RATE * SMOOTH[key]));
    for (let i = 1; i < n; i++) s[i] = s[i - 1] + (s[i] - s[i - 1]) * k;
    for (let i = n - 2; i >= 0; i--) s[i] = s[i + 1] + (s[i] - s[i + 1]) * k;
  }
  return out;
}

const tracks = build();

function read(track: Float32Array, t: number): number {
  const x = Math.min(track.length - 1, Math.max(0, t * RATE));
  const i = Math.floor(x);
  const j = Math.min(track.length - 1, i + 1);
  return track[i] + (track[j] - track[i]) * (x - i);
}

export class Reactive {
  private current: Signals | null = null;

  /** t : temps de partition ; dt : temps réel écoulé depuis la dernière image, en secondes. */
  sample(t: number, dt: number): Signals {
    const target = { bass: read(tracks.bass, t), energy: read(tracks.energy, t), shimmer: read(tracks.shimmer, t) };
    if (!this.current) return (this.current = target);
    for (const key of KEYS) {
      const step = CAPS[key] * dt;
      const d = target[key] - this.current[key];
      this.current[key] += Math.min(step, Math.max(-step, d));
    }
    return this.current;
  }
}
