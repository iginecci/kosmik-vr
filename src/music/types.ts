// Le format d'une section musicale. Voir src/music/sections/ et l'agent
// .claude/agents/compositeur.md.

import type { InstrumentId, InstrumentParams } from './instruments';
import type { SourceId } from './space';

interface NoteBase {
  /** Début, en secondes depuis le début de la section. */
  t: number;
  /** Tenue avant l'extinction, en secondes (ignorée par `bell`). Défaut 0. */
  dur?: number;
  /** Numéro MIDI (décimales permises) ou nom : 'A2', 'C#3', 'Eb4'. Pour `air`, centre du souffle. */
  note: number | string;
  /** Amplitude 0 à 1 (linéaire). Défaut 0,5. */
  vel?: number;
  /** Couche : groupe pour le muet/solo du studio ('bourdon', 'cloches'…). */
  layer: string;
  /** Source spatiale (src/music/space.ts). Absente : son non spatialisé, au centre. */
  source?: SourceId;
  /** Envoi vers la réverbération, 0 à 1. Défaut propre à l'instrument. */
  wet?: number;
  /** Envoi vers l'écho, 0 à 1. Défaut propre à l'instrument. */
  echo?: number;
}

/** Une note. `p` : paramètres de l'instrument (src/music/instruments.ts), sinon ses valeurs par défaut. */
export type NoteEvent = {
  [K in InstrumentId]: NoteBase & { inst: K; p?: Partial<InstrumentParams[K]> };
}[InstrumentId];

export interface ComposeContext {
  /** Durée du tableau dans la partition (src/score.ts), en secondes. */
  duration: number;
  /** Hasard reproductible, propre à ce tableau. Ne jamais utiliser Math.random. */
  rng: () => number;
}

export interface MusicSection {
  /** Une ligne : ce que la section fait entendre. Affichée au studio. */
  title: string;
  /** Renvoie toutes les notes de la section. Les extinctions peuvent déborder sur le tableau suivant. */
  compose(c: ComposeContext): NoteEvent[];
}
