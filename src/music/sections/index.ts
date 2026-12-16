// Registre des sections musicales. Une section par fichier ; la partition
// (src/score.ts) associe chaque tableau à une section par son nom.

import type { MusicSection } from '../types';
import { ouverture } from './ouverture';
import { rosace } from './rosace';
import { trame } from './trame';

export const MUSIC = { ouverture, trame, rosace } satisfies Record<string, MusicSection>;

export type MusicId = keyof typeof MUSIC;
