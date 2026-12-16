// Les instruments : de la synthèse pure, sans échantillons. Chaque note crée sa
// voix (quelques nœuds Web Audio), qui s'arrête et se libère d'elle-même.
//
// À vélocité 1, la crête d'une voix seule est d'environ 1. L'amplitude part
// toujours de 0 et n'y revient que par des rampes : pas de clic.

import { automate, automateAmp, meanOf, strike, swell, type Auto } from './envelope';
import { seeded } from './theory';

export interface SynthParams {
  /** Montée, en secondes. */
  attack: number;
  /** Extinction après la tenue, en secondes. */
  release: number;
  /** Timbre : 0 = presque sinusoïdal, 1 = riche comme une dent de scie. */
  bright: number;
  /** Coupure du filtre passe-bas, en Hz (valeur ou courbe). */
  cutoff: Auto;
  /** Résonance du filtre (0,5 à 4 ; au-delà, ça siffle). */
  q: number;
  /** Écart de hauteur maximal des oscillateurs désaccordés, en cents. */
  detune: number;
  /** Dérive lente de la hauteur, en cents. */
  drift: number;
  /** Nombre d'oscillateurs désaccordés (1 à 5). */
  unison: number;
  /** Sinus une octave en dessous, 0 à 1. */
  sub: number;
}

export interface BellParams {
  attack: number;
  /** Temps d'extinction jusqu'à −60 dB, en secondes. */
  decay: number;
  /** Rapport modulante / porteuse. Entier = harmonique ; 3,5 ou 1,4 = cloche. */
  ratio: number;
  /** Indice de modulation (brillance de l'attaque). */
  index: number;
  /** Durée de la brillance de l'attaque, en secondes. */
  shine: number;
  /** Coupure du passe-bas final, en Hz. */
  cutoff: number;
}

export interface SubParams {
  attack: number;
  release: number;
  /** Deuxième harmonique, 0 à 1 : rend le grave audible sur de petits haut-parleurs. */
  harm: number;
}

export interface AirParams {
  attack: number;
  release: number;
  /** Sélectivité du filtre : 1 = souffle large, 10 = sifflement accordé. */
  q: number;
  /** Centre du filtre, en multiple de la fréquence de la note (valeur ou courbe). */
  glide: Auto;
}

export interface InstrumentParams {
  drone: SynthParams;
  pad: SynthParams;
  bell: BellParams;
  sub: SubParams;
  air: AirParams;
}

export type InstrumentId = keyof InstrumentParams;

/** Ressources partagées par toutes les voix d'un même contexte audio. */
export interface Shared {
  /** Bruit blanc reproductible (écart type ≈ 0,3), lu en boucle. */
  noise: AudioBuffer;
  wave(bright: number): PeriodicWave;
}

export interface VoiceSpec<P> {
  freq: number;
  vel: number;
  dur: number;
  p: P;
  /** Temps du contexte audio où sonne l'instant `offset` de la note. */
  when: number;
  /** Secondes déjà écoulées dans la note (reprise après un saut), 0 sinon. */
  offset: number;
  /** Fondu d'entrée d'une note reprise en cours de route. */
  fade: number;
  /** Numéro propre à la note, pour décorréler les voix. */
  seed: number;
}

export interface Voice {
  output: AudioNode;
  sources: AudioScheduledSourceNode[];
}

export interface Instrument<P> {
  defaults: P;
  /** Envoi par défaut vers la réverbération et l'écho (0 à 1). */
  wet: number;
  echo: number;
  /** Durée totale jusqu'au silence, depuis le début de la note. */
  length(dur: number, p: P): number;
  build(ctx: BaseAudioContext, shared: Shared, v: VoiceSpec<P>): Voice;
}

export function createShared(ctx: BaseAudioContext): Shared {
  const length = Math.floor(ctx.sampleRate * 6);
  const noise = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = noise.getChannelData(0);
  const rnd = seeded(12345);
  for (let i = 0; i < length; i++) data[i] = (rnd() * 2 - 1) * 0.52;

  const waves = new Map<number, PeriodicWave>();
  return {
    noise,
    wave(bright) {
      const k = Math.round(Math.min(1, Math.max(0, bright)) * 20);
      let w = waves.get(k);
      if (!w) {
        // Harmoniques en 1/n^(1 + 2(1 − bright)) : de la dent de scie au quasi-sinus.
        const n = 64;
        const real = new Float32Array(n);
        const imag = new Float32Array(n);
        const tilt = 1 + 2 * (1 - k / 20);
        for (let h = 1; h < n; h++) imag[h] = 1 / h ** tilt;
        w = ctx.createPeriodicWave(real, imag);
        waves.set(k, w);
      }
      return w;
    },
  };
}

const nyquist = (ctx: BaseAudioContext) => ctx.sampleRate / 2;
const frac = (x: number) => x - Math.floor(x);

function gain(ctx: BaseAudioContext, value: number): GainNode {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
}

function oscillator(ctx: BaseAudioContext, freq: number, start: number, stop: number, wave?: PeriodicWave) {
  const o = ctx.createOscillator();
  if (wave) o.setPeriodicWave(wave);
  o.frequency.value = freq;
  o.start(start);
  o.stop(stop);
  return o;
}

/** Oscillateurs de l'unisson : [écart, en fraction de `detune` ; poids]. */
const UNISON: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0.5, 0.4],
  [-0.43, 0.4],
  [1, 0.25],
  [-0.91, 0.25],
];

/** Bourdon et nappe : oscillateurs désaccordés, passe-bas, enveloppe lente. */
function synth(defaults: SynthParams, sends: { wet: number; echo: number }): Instrument<SynthParams> {
  return {
    defaults,
    ...sends,
    length: (dur, p) => Math.max(p.attack, dur) + p.release,
    build(ctx, shared, v) {
      const { p } = v;
      const stop = v.when + Math.max(p.attack, v.dur) + p.release - v.offset + 0.05;
      const sources: AudioScheduledSourceNode[] = [];

      const amp = gain(ctx, 0);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = p.q;
      automate(filter.frequency, p.cutoff, v.when, v.offset, 1, 20, nyquist(ctx) * 0.9);
      filter.connect(amp);

      // Un oscillateur central à plein niveau, les désaccordés plus bas et décalés
      // de façon asymétrique. À niveaux égaux, deux oscillateurs désaccordés
      // s'annulent à chaque battement : sur un timbre sombre, tout le son pulse
      // (mesuré : 13 LU de creux toutes les 2 s à 147 Hz pour 6 cents).
      const n = Math.min(UNISON.length, Math.max(1, Math.round(p.unison)));
      const voices = UNISON.slice(0, n);
      const total = voices.reduce((s, [, w]) => s + w, 0);
      const wave = shared.wave(p.bright);
      voices.forEach(([spread, weight], i) => {
        const osc = oscillator(ctx, v.freq, v.when, stop, wave);
        osc.detune.value = p.detune * spread;
        if (p.drift > 0) {
          const lfo = oscillator(ctx, 0.05 + 0.05 * frac(v.seed * 0.618 + i * 0.37), v.when, stop);
          lfo.connect(gain(ctx, p.drift)).connect(osc.detune);
          sources.push(lfo);
        }
        osc.connect(gain(ctx, weight / total)).connect(filter);
        sources.push(osc);
      });
      if (p.sub > 0) {
        const sub = oscillator(ctx, v.freq / 2, v.when, stop);
        sub.connect(gain(ctx, p.sub * 0.5)).connect(filter);
        sources.push(sub);
      }

      automateAmp(amp.gain, swell(p.attack, v.dur, p.release), v.when, v.offset, v.fade, v.vel / (1 + p.sub * 0.5));
      return { output: amp, sources };
    },
  };
}

/** Cloche en synthèse FM : porteuse sinusoïdale, modulante qui s'éteint plus vite. */
const bell: Instrument<BellParams> = {
  defaults: { attack: 0.004, decay: 6, ratio: 3.5, index: 1, shine: 1.5, cutoff: 5000 },
  wet: 0.6,
  echo: 0.2,
  length: (_dur, p) => p.attack + p.decay,
  build(ctx, _shared, v) {
    const { p } = v;
    const stop = v.when + p.attack + p.decay - v.offset + 0.05;
    const carrier = oscillator(ctx, v.freq, v.when, stop);
    const modulator = oscillator(ctx, v.freq * p.ratio, v.when, stop);

    // Excursion de fréquence = indice × fréquence de la modulante, plus forte quand on joue fort.
    const depth = gain(ctx, 0);
    const deviation = p.index * v.freq * p.ratio * (0.4 + 0.6 * v.vel);
    automateAmp(depth.gain, strike(p.attack, p.shine), v.when, v.offset, v.fade, deviation);
    modulator.connect(depth).connect(carrier.frequency);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = Math.min(p.cutoff, nyquist(ctx) * 0.9);
    lowpass.Q.value = 0.5;
    const amp = gain(ctx, 0);
    automateAmp(amp.gain, strike(p.attack, p.decay), v.when, v.offset, v.fade, v.vel);
    carrier.connect(lowpass).connect(amp);
    return { output: amp, sources: [carrier, modulator] };
  },
};

/** Grave : sinus, plus un peu de deuxième harmonique. */
const sub: Instrument<SubParams> = {
  defaults: { attack: 4, release: 6, harm: 0.25 },
  wet: 0,
  echo: 0,
  length: (dur, p) => Math.max(p.attack, dur) + p.release,
  build(ctx, _shared, v) {
    const { p } = v;
    const stop = v.when + Math.max(p.attack, v.dur) + p.release - v.offset + 0.05;
    const amp = gain(ctx, 0);
    const fundamental = oscillator(ctx, v.freq, v.when, stop);
    fundamental.connect(amp);
    const second = oscillator(ctx, v.freq * 2, v.when, stop);
    second.connect(gain(ctx, p.harm)).connect(amp);
    automateAmp(amp.gain, swell(p.attack, v.dur, p.release), v.when, v.offset, v.fade, v.vel / (1 + p.harm));
    return { output: amp, sources: [fundamental, second] };
  },
};

/** Souffle : bruit passé dans un filtre passe-bande accordé sur la note. */
const air: Instrument<AirParams> = {
  defaults: { attack: 3, release: 4, q: 5, glide: 1 },
  wet: 0.5,
  echo: 0,
  length: (dur, p) => Math.max(p.attack, dur) + p.release,
  build(ctx, shared, v) {
    const { p } = v;
    const stop = v.when + Math.max(p.attack, v.dur) + p.release - v.offset + 0.05;
    const src = ctx.createBufferSource();
    src.buffer = shared.noise;
    src.loop = true;
    src.start(v.when, (v.seed * 1.618) % shared.noise.duration);
    src.stop(stop);

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = p.q;
    automate(band.frequency, p.glide, v.when, v.offset, v.freq, 20, nyquist(ctx) * 0.9);

    // Un passe-bande ne garde qu'une fraction du bruit : on compense pour viser
    // un écart type d'environ 0,2 (crêtes vers 0,7) à vélocité 1.
    const center = v.freq * meanOf(p.glide);
    const kept = Math.sqrt((1.57 * center) / p.q / nyquist(ctx));
    const makeup = Math.min(30, 0.2 / (0.3 * kept));

    const amp = gain(ctx, 0);
    automateAmp(amp.gain, swell(p.attack, v.dur, p.release), v.when, v.offset, v.fade, v.vel * makeup);
    src.connect(band).connect(amp);
    return { output: amp, sources: [src] };
  },
};

export const INSTRUMENTS: { [K in InstrumentId]: Instrument<InstrumentParams[K]> } = {
  drone: synth(
    { attack: 8, release: 10, bright: 0.25, cutoff: 900, q: 0.7, detune: 6, drift: 4, unison: 2, sub: 0 },
    { wet: 0.35, echo: 0 },
  ),
  pad: synth(
    { attack: 4, release: 6, bright: 0.6, cutoff: 1600, q: 0.6, detune: 14, drift: 5, unison: 3, sub: 0 },
    { wet: 0.5, echo: 0 },
  ),
  bell,
  sub,
  air,
};
