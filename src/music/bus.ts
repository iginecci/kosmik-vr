// Bus d'effets partagés : réverbération et écho. Les voix y envoient une part
// de leur signal ; les retours ne sont pas spatialisés (son diffus).

import { seeded } from './theory';

/**
 * Réponse impulsionnelle synthétique d'un très grand espace : bruit qui décroît
 * de 60 dB en `seconds`, de plus en plus sombre (les aigus s'éteignent d'abord).
 * Reproductible : même graine, même salle, en direct comme hors ligne.
 */
function impulse(ctx: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.floor(seconds * sr);
  const pre = Math.floor(0.02 * sr); // pré-délai
  const buffer = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    const rnd = seeded(seed + ch * 101);
    let lp = 0;
    for (let i = pre; i < length; i++) {
      const x = (i - pre) / (length - pre);
      const env = Math.exp(-6.9 * x) * Math.min(1, (i - pre) / (0.04 * sr));
      // Passe-bas à un pôle qui se ferme avec le temps ; le niveau est compensé
      // pour que seule la couleur change, pas la décroissance des graves.
      const k = 0.85 * Math.exp(-3 * x) + 0.05;
      lp += k * (rnd() * 2 - 1 - lp);
      d[i] = (lp * env) / Math.sqrt(k / (2 - k));
    }
  }
  return buffer;
}

/** Crée la réverbération et renvoie son entrée. */
export function createReverb(ctx: BaseAudioContext, out: AudioNode, level: number): GainNode {
  const input = ctx.createGain();
  const convolver = ctx.createConvolver();
  convolver.buffer = impulse(ctx, 6, 7);
  const ret = ctx.createGain();
  ret.gain.value = level;
  input.connect(convolver).connect(ret).connect(out);
  return input;
}

/**
 * Écho en ping-pong (gauche puis droite), qui s'assombrit à chaque répétition.
 * Une part du retour nourrit la réverbération. Renvoie l'entrée.
 */
export function createEcho(
  ctx: BaseAudioContext,
  out: AudioNode,
  reverb: AudioNode,
  level: number,
  time = 0.55,
  feedback = 0.42,
): GainNode {
  const input = ctx.createGain();
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 200;
  const left = ctx.createDelay(2);
  const right = ctx.createDelay(2);
  left.delayTime.value = right.delayTime.value = time;
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 2600;
  const fb = ctx.createGain();
  fb.gain.value = feedback; // < 1 : la boucle s'éteint toujours

  input.connect(highpass).connect(left);
  left.connect(lowpass).connect(right);
  right.connect(fb).connect(left);

  const merger = ctx.createChannelMerger(2);
  left.connect(merger, 0, 0);
  right.connect(merger, 0, 1);
  const ret = ctx.createGain();
  ret.gain.value = level;
  merger.connect(ret).connect(out);
  const toReverb = ctx.createGain();
  toReverb.gain.value = 0.3;
  ret.connect(toReverb).connect(reverb);
  return input;
}
