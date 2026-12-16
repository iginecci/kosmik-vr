// PROVISOIRE : sert à éprouver le moteur. À remplacer à l'étape 4.

import type { SourceId } from '../space';
import { between } from '../theory';
import type { MusicSection, NoteEvent } from '../types';

const RING: SourceId[] = ['essaim-a', 'zenith', 'essaim-b', 'essaim-c'];

// Une figure de cinq notes qui tourne, comme les secteurs d'une rosace.
const FIGURE = ['D5', 'A4', 'F5', 'C5', 'G4'];

export const rosace: MusicSection = {
  title: 'Figure de cloches qui tourne autour de la tête, nappe aiguë, extinction finale',
  compose({ duration: d, rng }) {
    const end = d - 8; // tout s'éteint pendant la dissolution finale
    const notes: NoteEvent[] = [
      { inst: 'drone', layer: 'bourdon', t: 0, dur: end, note: 'D3', vel: 0.2, source: 'halo-b', p: { attack: 6, release: 12 } },
      { inst: 'drone', layer: 'bourdon', t: 2, dur: end - 2, note: 'A2', vel: 0.16, source: 'sol', p: { attack: 8, release: 12, bright: 0.15 } },
      { inst: 'sub', layer: 'grave', t: 0, dur: end - 4, note: 'D2', vel: 0.22, p: { attack: 4, release: 10 } },
    ];
    for (const [i, note] of ['D4', 'A4', 'E5'].entries()) {
      notes.push({
        inst: 'pad', layer: 'nappe', t: 1 + i, dur: end - 6, note, vel: 0.08, source: (['halo-a', 'halo-b', 'zenith'] as const)[i],
        p: { attack: 6, release: 10, cutoff: [[0, 1200], [end, 2400]], bright: 0.5 },
      });
    }

    // La figure : une note toutes les ~1,1 s, en arche (crescendo puis decrescendo).
    let k = 0;
    for (let t = 2; t < end; t += between(rng, 0.95, 1.25), k++) {
      const arch = Math.sin((Math.PI * t) / end);
      notes.push({
        inst: 'bell', layer: 'cloches', t, note: FIGURE[k % FIGURE.length], vel: 0.08 + 0.1 * arch,
        source: RING[k % RING.length], echo: 0.35, p: { decay: 5 },
      });
    }

    // Un souffle lointain qui traverse la fin.
    notes.push({
      inst: 'air', layer: 'souffle', t: end - 10, dur: 6, note: 'A5', vel: 0.14, source: 'loin',
      p: { attack: 4, release: 6, q: 4, glide: [[0, 0.9], [12, 1.2]] },
    });
    return notes;
  },
};
