import * as THREE from 'three';

// Nappe générative spatialisée : quelques bourdons accordés, chacun porté par
// une source ponctuelle (panoramique HRTF) qui tourne lentement autour du
// spectateur. L'écouteur est attaché à la caméra, donc suit la tête en VR.

interface Voice {
  node: THREE.PositionalAudio;
  radius: number;
  height: number;
  speed: number;
  phase: number;
}

const VOICES = [
  { freq: 55.0, radius: 3.0, height: 0.4, speed: 0.05 },
  { freq: 82.5, radius: 3.5, height: 1.6, speed: -0.035 },
  { freq: 137.5, radius: 2.5, height: 2.4, speed: 0.06 },
  { freq: 220.0, radius: 4.0, height: 1.2, speed: -0.045 },
];

export function createSoundscape(camera: THREE.Camera, scene: THREE.Scene) {
  let listener: THREE.AudioListener | null = null;
  const voices: Voice[] = [];

  function start() {
    if (listener) {
      void listener.context.resume();
      return;
    }
    listener = new THREE.AudioListener();
    camera.add(listener);
    const ctx = listener.context;
    void ctx.resume();

    listener.gain.gain.setValueAtTime(0, ctx.currentTime);
    listener.gain.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 6); // fondu d'entrée

    VOICES.forEach((v, i) => {
      const out = ctx.createGain();
      out.gain.value = 0.5;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = v.freq * 4;
      filter.connect(out);

      // Deux oscillateurs légèrement désaccordés : battement lent et vivant.
      for (const [type, detune] of [['sine', -4], ['triangle', 5]] as const) {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = v.freq;
        osc.detune.value = detune;
        osc.connect(filter);
        osc.start();
      }

      // Respiration très lente du volume (période de 15 à 30 s).
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.035 + 0.01 * i;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = 0.3;
      lfo.connect(lfoDepth).connect(out.gain);
      lfo.start();

      const node = new THREE.PositionalAudio(listener!);
      node.setRefDistance(1.5);
      node.setRolloffFactor(1);
      node.setNodeSource(out as unknown as AudioScheduledSourceNode);
      scene.add(node);

      voices.push({ node, radius: v.radius, height: v.height, speed: v.speed, phase: i * 1.7 });
    });
  }

  function update(seconds: number) {
    for (const v of voices) {
      const a = v.phase + seconds * v.speed;
      v.node.position.set(Math.cos(a) * v.radius, v.height, Math.sin(a) * v.radius);
    }
  }

  return { start, update };
}
