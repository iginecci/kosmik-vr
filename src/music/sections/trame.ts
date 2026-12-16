// PROVISOIRE : sert à éprouver le moteur. À remplacer à l'étape 4.

import type { SourceId } from '../space';
import { between, MODES, pick, scale } from '../theory';
import type { MusicSection, NoteEvent } from '../types';

const SWARM: SourceId[] = ['essaim-a', 'essaim-b', 'essaim-c'];
const PAD_SOURCES: SourceId[] = ['halo-a', 'halo-b', 'zenith', 'sol'];

// Quatre accords de dix secondes en ré dorien, avec leur fondamentale au grave.
const CHORDS: Array<{ root: string; voices: string[] }> = [
  { root: 'D2', voices: ['D3', 'A3', 'C4', 'E4'] },
  { root: 'Bb1', voices: ['Bb2', 'F3', 'A3', 'C4'] },
  { root: 'G1', voices: ['G2', 'D3', 'F3', 'A3'] },
  { root: 'A1', voices: ['A2', 'D3', 'E3', 'A3'] },
];

export const trame: MusicSection = {
  title: 'Nappe en ré dorien sur quatre accords, cloches clairsemées',
  compose({ duration: d, rng }) {
    const notes: NoteEvent[] = [
      // Le bourdon de ré continue, plus discret, sous les accords.
      { inst: 'drone', layer: 'bourdon', t: 0, dur: d - 4, note: 'D3', vel: 0.18, source: 'halo-a', p: { attack: 8, release: 10 } },
    ];

    const span = d / CHORDS.length;
    CHORDS.forEach((chord, c) => {
      const t = c * span;
      chord.voices.forEach((note, v) => {
        notes.push({
          inst: 'pad', layer: 'nappe', t: t + v * 0.3, dur: span - 1, note, vel: 0.11,
          source: PAD_SOURCES[(v + c) % PAD_SOURCES.length], p: { attack: 4, release: 6 },
        });
      });
      notes.push({ inst: 'sub', layer: 'grave', t, dur: span - 1, note: chord.root, vel: 0.26, p: { attack: 3, release: 5, harm: 0.35 } });
    });

    // Cloches : pentatonique mineure de ré, une toutes les deux secondes environ.
    const bells = scale('D4', MODES.pentaMineure, 2);
    for (let t = 1.5; t < d - 3; t += between(rng, 1.6, 3)) {
      notes.push({
        inst: 'bell', layer: 'cloches', t, note: pick(rng, bells), vel: between(rng, 0.1, 0.18),
        source: pick(rng, SWARM), echo: 0.3,
      });
    }
    return notes;
  },
};
