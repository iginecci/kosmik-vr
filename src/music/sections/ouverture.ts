// PROVISOIRE : sert à éprouver le moteur. À remplacer à l'étape 4.

import type { SourceId } from '../space';
import { between, pick } from '../theory';
import type { MusicSection, NoteEvent } from '../types';

const SWARM: SourceId[] = ['essaim-a', 'essaim-b', 'essaim-c'];

export const ouverture: MusicSection = {
  title: 'Bourdon de ré qui émerge du silence, souffles, premières cloches',
  compose({ duration: d, rng }) {
    const notes: NoteEvent[] = [
      // Bourdon : ré et la, tenus toute la section, montée très lente, filtre qui s'ouvre.
      {
        inst: 'drone', layer: 'bourdon', t: 0, dur: d, note: 'D3', vel: 0.3, source: 'halo-a',
        p: { attack: 14, release: 12, cutoff: [[0, 260], [d, 900]] },
      },
      {
        inst: 'drone', layer: 'bourdon', t: 5, dur: d - 5, note: 'A3', vel: 0.2, source: 'halo-b',
        p: { attack: 14, release: 12, cutoff: [[0, 300], [d - 5, 1000]] },
      },
      // Grave : non spatialisé (les basses ne se localisent pas).
      { inst: 'sub', layer: 'grave', t: 8, dur: d - 8, note: 'D2', vel: 0.3, p: { attack: 10, release: 12 } },
    ];

    // Souffles accordés, qui glissent un peu vers l'aigu.
    for (let i = 0; i < 4; i++) {
      notes.push({
        inst: 'air', layer: 'souffle', t: 6 + i * 7 + between(rng, 0, 2), dur: 5,
        note: pick(rng, ['D5', 'A5', 'F5']), vel: 0.16, source: pick(rng, SWARM),
        p: { attack: 3, release: 5, q: 6, glide: [[0, 1], [10, 1.12]] },
      });
    }

    // Premières cloches, rares, dans la fin de la section.
    for (const [t, note] of [[24, 'A4'], [29.5, 'D5'], [34, 'E5'], [37, 'A4']] as const) {
      notes.push({
        inst: 'bell', layer: 'cloches', t: t + between(rng, -0.4, 0.4), note, vel: 0.18,
        source: pick(rng, SWARM), echo: 0.25,
      });
    }
    return notes;
  },
};
