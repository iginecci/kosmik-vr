// Toutes les notes de la pièce, en temps de partition, calculées une fois au
// chargement à partir de la partition (src/score.ts) et des sections musicales.
// Comme la musique est connue d'avance, le direct, les sauts, le rendu hors
// ligne (et plus tard le pont son → image) lisent la même liste.

import { sections } from '../score';
import { INSTRUMENTS, type InstrumentId } from './instruments';
import { MUSIC } from './sections';
import { SOURCES, type SourceId } from './space';
import { hz, seeded, seedOf } from './theory';
import type { NoteEvent } from './types';

export interface TimedNote {
  /** Rang dans la liste, sert aussi de graine propre à la note. */
  id: number;
  /** Tableau de la partition qui l'a écrite. */
  section: string;
  /** Début, et instant où la note est entièrement éteinte, en temps de partition. */
  start: number;
  end: number;
  freq: number;
  vel: number;
  dur: number;
  wet: number;
  echo: number;
  layer: string;
  source?: SourceId;
  inst: InstrumentId;
  /** Paramètres complets (valeurs par défaut de l'instrument + ceux de la note). */
  params: Record<string, unknown>;
}

/** Au-delà, la charge processeur devient risquée : avertissement. */
export const MAX_POLYPHONY = 48;

export interface Timeline {
  notes: TimedNote[];
  layers: string[];
  warnings: string[];
}

const mmss = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

function build(): Timeline {
  const notes: TimedNote[] = [];
  const warnings: string[] = [];
  const layers = new Set<string>();

  for (const s of sections) {
    let events: NoteEvent[];
    try {
      events = MUSIC[s.music].compose({ duration: s.duration, rng: seeded(seedOf(s.id)) });
    } catch (err) {
      console.error(err);
      warnings.push(`« ${s.id} » : la section musicale « ${s.music} » a échoué (${String(err)}) — ignorée`);
      continue;
    }
    for (const ev of events) {
      const where = `« ${s.id} » à ${ev.t.toFixed(2)} s`;
      const inst = INSTRUMENTS[ev.inst];
      if (!inst) {
        warnings.push(`${where} : instrument inconnu « ${String(ev.inst)} »`);
        continue;
      }
      let freq: number;
      try {
        freq = hz(ev.note);
      } catch (err) {
        warnings.push(`${where} : ${String((err as Error).message)}`);
        continue;
      }
      if (freq < 20 || freq > 12000) warnings.push(`${where} : fréquence ${freq.toFixed(0)} Hz hors de 20–12 000 Hz`);
      if (ev.t < 0 || ev.t > s.duration) warnings.push(`${where} : début hors du tableau (0–${s.duration} s)`);
      if (ev.source !== undefined && !(ev.source in SOURCES)) {
        warnings.push(`${where} : source inconnue « ${ev.source} »`);
        continue;
      }
      const defaults = inst.defaults as unknown as Record<string, unknown>;
      for (const key of Object.keys(ev.p ?? {})) {
        if (!(key in defaults)) warnings.push(`${where} : paramètre « ${key} » inconnu pour « ${ev.inst} »`);
      }
      const clamp01 = (v: number, what: string) => {
        if (v < 0 || v > 1) warnings.push(`${where} : ${what} = ${v} ramené entre 0 et 1`);
        return Math.min(1, Math.max(0, v));
      };
      const params = { ...defaults, ...ev.p };
      const dur = Math.max(0, ev.dur ?? 0);
      const start = s.start + ev.t;
      const length = (inst.length as (d: number, p: unknown) => number)(dur, params);
      layers.add(ev.layer);
      notes.push({
        id: 0,
        section: s.id,
        start,
        end: start + length,
        freq,
        vel: clamp01(ev.vel ?? 0.5, 'vel'),
        dur,
        wet: clamp01(ev.wet ?? inst.wet, 'wet'),
        echo: clamp01(ev.echo ?? inst.echo, 'echo'),
        layer: ev.layer,
        source: ev.source,
        inst: ev.inst,
        params,
      });
    }
  }

  notes.sort((a, b) => a.start - b.start);
  notes.forEach((n, i) => (n.id = i));

  const peak = polyphony(notes, -Infinity, Infinity);
  if (peak.count > MAX_POLYPHONY) {
    warnings.push(`polyphonie de ${peak.count} voix à ${mmss(peak.at)} (plafond conseillé : ${MAX_POLYPHONY})`);
  }
  for (const w of warnings) console.warn(`[musique] ${w}`);
  return { notes, layers: [...layers], warnings };
}

/** Nombre maximal de notes qui sonnent ensemble entre `from` et `to`, et quand. */
export function polyphony(notes: readonly TimedNote[], from: number, to: number): { count: number; at: number } {
  const edges: Array<[number, number]> = [];
  for (const n of notes) {
    if (n.end <= from || n.start >= to) continue;
    edges.push([Math.max(from, n.start), 1], [n.end, -1]);
  }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let count = 0;
  let best = { count: 0, at: from };
  for (const [t, d] of edges) {
    count += d;
    if (count > best.count) best = { count, at: t };
  }
  return best;
}

export const timeline: Timeline = build();

/** Indice de la première note qui commence à `t` ou après. */
export function firstFrom(t: number): number {
  const { notes } = timeline;
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Notes commencées avant `t` et qui sonnent encore à `t`. */
export function soundingAt(t: number): TimedNote[] {
  const out: TimedNote[] = [];
  const last = firstFrom(t);
  for (let i = 0; i < last; i++) if (timeline.notes[i].end > t) out.push(timeline.notes[i]);
  return out;
}
