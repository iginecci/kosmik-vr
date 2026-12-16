// Moteur musical : joue les notes de la partition sur un contexte audio, en
// direct ou hors ligne, les spatialise et les mixe.
//
//   voix → coupure (pause, saut) → couloir de la couche ─┬→ source → champ ambisonique ─┐
//                                                        └→ non spatialisé ─────────────┤
//                                  envoi réverbération → couloir → réverbération ───────┤
//                                  envoi écho          → couloir → écho ────────────────┤
//   somme → passe-haut 25 Hz → niveau général → fondu d'entrée → écrêteur doux → sortie
//
// Spatialisation : chaque source est encodée dans un champ ambisonique d'ordre 1
// (4 gains selon sa direction et sa distance), restitué par 8 haut-parleurs
// virtuels aux sommets d'un cube autour de la tête, chacun rendu par un
// panoramique HRTF immobile. La rotation de la tête ne change que les gains de
// restitution. Mesuré : un panoramique HRTF dont la direction change (source qui
// bouge, tête qui tourne) produit dans Chrome des pointes parasites large bande
// à ~30 dB sous le signal ; immobile, aucune. Le son suit la rotation de la tête,
// pas ses déplacements (sources à 2 m et plus).
//
// Les couloirs (un par couche) portent le muet/solo du studio. Le même code sert
// en direct (ordonnanceur à anticipation, calé sur l'horloge maîtresse) et hors
// ligne (toute une fenêtre programmée d'un coup, pour le rendu mesuré).

import { createEcho, createReverb } from './bus';
import { createShared, INSTRUMENTS, type Instrument, type Shared } from './instruments';
import { MAX_SOURCES, SOURCES, type SourceId, type Vec3 } from './space';
import { firstFrom, soundingAt, timeline, type TimedNote } from './timeline';

/** Correspondance entre temps de partition et temps du contexte audio (src/clock.ts). */
export interface TimeMap {
  /** Change à chaque saut, pause ou reprise : le moteur coupe et reprogramme tout. */
  readonly epoch: number;
  /** Instant du contexte audio où programmer le temps de partition `t` ; null à l'arrêt. */
  toContextTime(t: number): number | null;
  fromContextTime(c: number): number | null;
}

export interface LayerState {
  mute: boolean;
  solo: boolean;
}

/**
 * Anticipation de l'ordonnanceur : couvre un retard du fil principal (minuteries
 * ralenties, image bloquée) jusqu'à ~1 s. Un saut annule de toute façon ce qui
 * est programmé.
 */
const LOOKAHEAD = 1;
const TICK_MS = 40;
/**
 * Pause, saut, entrée en VR : les voix et la sortie générale s'éteignent en
 * KILL secondes (sans clic), puis la pièce reprend et la sortie remonte en
 * RESUME_MASTER secondes. Jamais de retour brusque du son.
 */
const KILL = 0.4;
const RESUME_MASTER = 2;
/** Fondu d'entrée de chaque note reprise en cours de route (sous la remontée générale). */
const RESUME_FADE = 0.3;
/** Rotation de la tête en deçà de laquelle le décodeur n'est pas reprogrammé (radians). */
const HEAD_EPS = (0.25 * Math.PI) / 180;
/** Durée de la rampe du décodeur à chaque mise à jour de la tête. */
const HEAD_RAMP = 0.02;
/** Pas de l'automation des positions des sources. */
const MOTION_STEP = 0.1;
/** Garde-fou : au-delà, les nouvelles notes sont ignorées (et comptées). */
const MAX_VOICES = 128;

/** Niveau général. Calé au rendu mesuré : sections provisoires vers −20 LUFS. */
const MASTER = 0.4;
const REVERB_RETURN = 0.6;
const ECHO_RETURN = 0.45;
/** Distance (m) en deçà de laquelle une source n'est plus renforcée ; au-delà, gain en 1/d. */
const REF_DISTANCE = 2;

/** Haut-parleurs virtuels : sommets d'un cube, en coordonnées de la tête (x droite, y haut, −z devant). */
const SPEAKERS: Vec3[] = [-1, 1].flatMap((x) =>
  [-1, 1].flatMap((y) => [-1, 1].map((z) => ({ x: x / Math.sqrt(3), y: y / Math.sqrt(3), z: z / Math.sqrt(3) }))),
);
/** Poids de l'ordre 1 au décodage (« max-rE » en 3D : 3 × 0,577) : lobes arrière réduits. */
const ORDER1 = 3 * 0.577;
/** Fondu d'entrée au tout premier démarrage du son. */
const FADE_IN = 2.5;
/** Seuil de l'écrêteur doux : en dessous (−3,1 dBFS), le signal passe intact. */
export const SAFETY_KNEE = 0.7;

interface ActiveVoice {
  kill: GainNode;
  sources: AudioScheduledSourceNode[];
  start: number;
  end: number;
  source?: SourceId;
}

/** Encodeur d'une source : entrée, puis gains W (omni), X, Y, Z (direction × distance). */
interface Encoder {
  input: GainNode;
  gains: [GainNode, GainNode, GainNode, GainNode];
}

/** Gains ambisoniques d'une source à la position p (relative à la tête). */
function encode(p: Vec3): [number, number, number, number] {
  const d = Math.hypot(p.x, p.y, p.z) || 1;
  const g = Math.min(1, REF_DISTANCE / d);
  return [g, (g * p.x) / d, (g * p.y) / d, (g * p.z) / d];
}

/** Courbe de l'écrêteur, pour une entrée préalablement divisée par 2 (accepte jusqu'à +6 dBFS). */
function softClipCurve(): Float32Array<ArrayBuffer> {
  const n = 4096;
  const curve = new Float32Array(n);
  const room = 0.98 - SAFETY_KNEE;
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    curve[i] = Math.sign(x) * (a <= SAFETY_KNEE ? a : SAFETY_KNEE + room * Math.tanh((a - SAFETY_KNEE) / room));
  }
  return curve;
}

/** Rotation d'un vecteur par un quaternion. */
function rotate(q: { x: number; y: number; z: number; w: number }, x: number, y: number, z: number): Vec3 {
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  return {
    x: ix * q.w - iw * q.x - iy * q.z + iz * q.y,
    y: iy * q.w - iw * q.y - iz * q.x + ix * q.z,
    z: iz * q.w - iw * q.z - ix * q.y + iy * q.x,
  };
}

export class MusicEngine {
  readonly layers: readonly string[] = timeline.layers;
  readonly layerState = new Map<string, LayerState>();
  /** Notes ignorées faute de voix libre (devrait rester à 0). */
  dropped = 0;
  /** Cap du spectateur (radians, 0 = −z), pour la carte du studio. */
  heading = 0;

  private readonly shared: Shared;
  private readonly sum: GainNode;
  private readonly fader: GainNode;
  private readonly reverbIn: GainNode;
  private readonly echoIn: GainNode;
  private readonly encoders = new Map<SourceId, Encoder>();
  /** Gains de restitution X, Y, Z de chaque haut-parleur virtuel (suivent la tête). */
  private readonly decoders: Array<[GainNode, GainNode, GainNode]> = [];
  /** Dernières valeurs programmées des gains du décodeur (même ordre, à plat). */
  private readonly decoderValues: number[] = [];
  private headQ: { x: number; y: number; z: number; w: number } | null = null;
  /** Fin de la dernière rampe du décodeur, en temps du contexte. */
  private headEnd = -1;
  private readonly lanes = new Map<string, { layer: string; node: GainNode }>();
  private readonly analysers: AnalyserNode[] = [];
  private readonly meterBuffer = new Float32Array(2048);
  private active: ActiveVoice[] = [];
  private map: TimeMap | null = null;
  private epoch = -1;
  /** Temps de partition jusqu'où les notes sont programmées (null : à reprogrammer). */
  private cursor: number | null = null;
  private motionCursor = 0;
  private started = false;
  private readonly offline: boolean;

  constructor(
    readonly ctx: BaseAudioContext,
    opts: { measure?: boolean } = {},
  ) {
    this.offline = !(ctx instanceof AudioContext);
    const ids = Object.keys(SOURCES) as SourceId[];
    if (ids.length > MAX_SOURCES) throw new Error(`${ids.length} sources spatiales, plafond ${MAX_SOURCES}`);
    this.shared = createShared(ctx);
    for (const layer of this.layers) this.layerState.set(layer, { mute: false, solo: false });

    this.sum = ctx.createGain();
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 25;
    const master = ctx.createGain();
    master.gain.value = MASTER;
    this.fader = ctx.createGain();
    this.fader.gain.value = opts.measure ? 1 : 0;
    const clipIn = ctx.createGain();
    clipIn.gain.value = 0.5;
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClipCurve();
    shaper.oversample = '4x';
    this.sum.connect(highpass).connect(master).connect(this.fader).connect(clipIn).connect(shaper);

    this.reverbIn = createReverb(ctx, this.sum, REVERB_RETURN);
    this.echoIn = createEcho(ctx, this.sum, this.reverbIn, ECHO_RETURN);

    // Champ ambisonique d'ordre 1 : quatre bus mono W, X, Y, Z (axes du monde).
    const field = [0, 1, 2, 3].map(() => {
      const bus = ctx.createGain();
      bus.channelCount = 1;
      bus.channelCountMode = 'explicit';
      return bus;
    });
    for (const id of ids) {
      const input = ctx.createGain();
      const initial = encode(SOURCES[id](0));
      const gains = field.map((bus, i) => {
        const g = ctx.createGain();
        g.gain.value = initial[i];
        input.connect(g).connect(bus);
        return g;
      }) as Encoder['gains'];
      this.encoders.set(id, { input, gains });
    }
    // Restitution : chaque haut-parleur virtuel reçoit W/N + (ORDER1/N) (u·XYZ),
    // u étant sa direction ramenée dans les axes du monde, puis passe par un
    // panoramique HRTF qui, lui, ne bouge jamais.
    const n = SPEAKERS.length;
    for (const u of SPEAKERS) {
      const input = ctx.createGain();
      const w = ctx.createGain();
      w.gain.value = 1 / n;
      field[0].connect(w).connect(input);
      const xyz = ([u.x, u.y, u.z] as const).map((c, i) => {
        const g = ctx.createGain();
        g.gain.value = (ORDER1 / n) * c;
        this.decoderValues.push(g.gain.value);
        field[i + 1].connect(g).connect(input);
        return g;
      }) as [GainNode, GainNode, GainNode];
      this.decoders.push(xyz);
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 1;
      p.positionX.value = u.x;
      p.positionY.value = u.y;
      p.positionZ.value = u.z;
      input.connect(p).connect(this.sum);
    }

    if (opts.measure) {
      // Quatre canaux : avant l'écrêteur (gauche, droite), puis après.
      const merger = ctx.createChannelMerger(4);
      const pre = ctx.createChannelSplitter(2);
      const post = ctx.createChannelSplitter(2);
      this.fader.connect(pre);
      shaper.connect(post);
      pre.connect(merger, 0, 0);
      pre.connect(merger, 1, 1);
      post.connect(merger, 0, 2);
      post.connect(merger, 1, 3);
      ctx.destination.channelInterpretation = 'discrete';
      merger.connect(ctx.destination);
    } else {
      shaper.connect(ctx.destination);
      const split = ctx.createChannelSplitter(2);
      shaper.connect(split);
      for (let ch = 0; ch < 2; ch++) {
        const a = ctx.createAnalyser();
        a.fftSize = this.meterBuffer.length;
        split.connect(a, ch);
        this.analysers.push(a);
      }
    }
  }

  // --- Direct ---------------------------------------------------------------------------

  /** Branche le moteur sur l'horloge maîtresse et lance l'ordonnanceur. */
  attach(map: TimeMap) {
    this.map = map;
    setInterval(() => this.tick(), TICK_MS);
  }

  /** À appeler sur un geste de l'utilisateur (clic, touche, entrée en VR). */
  start() {
    const ctx = this.ctx;
    if (!(ctx instanceof AudioContext)) return;
    if (ctx.state !== 'running') void ctx.resume();
    if (this.started) return;
    this.started = true;
    // Le temps audio est figé tant que le contexte est suspendu : le fondu
    // commencera réellement à la reprise.
    const g = this.fader.gain;
    g.cancelScheduledValues(0);
    g.setValueAtTime(0, ctx.currentTime);
    g.linearRampToValueAtTime(1, ctx.currentTime + FADE_IN);
  }

  /** Mène la sortie générale à `to` entre `at` et `at + duration`, depuis sa valeur à `at`. */
  private fadeMaster(to: number, at: number, duration: number) {
    const g = this.fader.gain;
    if (typeof g.cancelAndHoldAtTime === 'function') {
      g.cancelAndHoldAtTime(at);
    } else {
      // Firefox : pas de cancelAndHoldAtTime. Valeur courante, à quelques ms près.
      g.cancelScheduledValues(at);
      g.setValueAtTime(g.value, at);
    }
    g.linearRampToValueAtTime(to, at + duration);
  }

  get running() {
    return this.started && this.ctx.state === 'running';
  }

  /** Programme ce qui doit sonner dans les LOOKAHEAD prochaines secondes. Appelé en boucle. */
  tick() {
    const map = this.map;
    if (!map) return;
    const now = this.ctx.currentTime;
    if (map.epoch !== this.epoch) {
      this.epoch = map.epoch;
      this.flush(now);
      // Avant le premier geste, la sortie est à 0 et start() s'occupe du fondu.
      if (this.started) this.fadeMaster(0, now, KILL);
      this.cursor = null;
    }
    if (this.cursor === null) {
      // Reprise : on attend que les voix coupées se soient tues.
      const at = now + KILL;
      const from = map.fromContextTime(at);
      if (from === null) return;
      this.restart(from, at, RESUME_FADE);
      if (this.started) this.fadeMaster(1, at, RESUME_MASTER);
      this.cursor = from;
    }
    const to = map.fromContextTime(now + LOOKAHEAD);
    if (to === null) return;
    if (to > this.cursor) {
      this.scheduleRange(this.cursor, to, map, now);
      this.cursor = to;
    }
    this.scheduleMotion(to + MOTION_STEP, map);
    this.active = this.active.filter((v) => v.end > now);
  }

  /** Coupe toutes les voix en cours ou programmées, avec un fondu court. */
  private flush(now: number) {
    for (const v of this.active) {
      v.kill.gain.setValueAtTime(1, now);
      v.kill.gain.linearRampToValueAtTime(0, now + KILL);
      for (const s of v.sources) {
        try {
          s.stop(now + KILL + 0.02);
        } catch {
          // déjà arrêtée
        }
      }
    }
    this.active = [];
  }

  // --- Hors ligne ---------------------------------------------------------------------

  /** Programme d'un coup la fenêtre [from, to] de la partition, à partir du temps 0 du contexte. */
  renderWindow(from: number, to: number) {
    const map: TimeMap = { epoch: 0, toContextTime: (t) => t - from, fromContextTime: (c) => c + from };
    this.restart(from, 0, 0.02);
    this.scheduleRange(from, to, map, 0);
    this.scheduleMotion(to, map);
  }

  // --- Programmation ------------------------------------------------------------------

  /** Repart de `from` (temps de partition), entendu à `at` (temps du contexte). */
  private restart(from: number, at: number, fade: number) {
    // Les sources sautent à leur nouvelle position quand les anciennes voix se sont tues.
    for (const [id, enc] of this.encoders) {
      const v = encode(SOURCES[id](from));
      enc.gains.forEach((g, i) => {
        g.gain.cancelScheduledValues(at);
        g.gain.setValueAtTime(v[i], at);
      });
    }
    this.motionCursor = from;
    for (const n of soundingAt(from)) {
      if (n.end - from > fade) this.play(n, at, from - n.start, fade);
    }
  }

  /** Notes qui commencent dans [a, b). */
  private scheduleRange(a: number, b: number, map: TimeMap, now: number) {
    const { notes } = timeline;
    for (let i = firstFrom(a); i < notes.length && notes[i].start < b; i++) {
      const n = notes[i];
      const when = map.toContextTime(n.start);
      if (when === null) return;
      if (when >= now) {
        this.play(n, when, 0, 0);
      } else {
        // En retard (fil principal bloqué) : on prend la note en cours de route,
        // avec un fondu d'autant plus long que le retard est grand.
        const at = now + 0.02;
        const offset = at - when;
        const fade = Math.min(1.5, Math.max(0.03, offset * 0.5));
        if (n.end - n.start > offset + fade) this.play(n, at, offset, fade);
      }
    }
  }

  /** Déplacements des sources, en rampes, jusqu'au temps de partition `until`. */
  private scheduleMotion(until: number, map: TimeMap) {
    while (this.motionCursor + MOTION_STEP <= until) {
      this.motionCursor += MOTION_STEP;
      const at = map.toContextTime(this.motionCursor);
      if (at === null) return;
      for (const [id, enc] of this.encoders) {
        const v = encode(SOURCES[id](this.motionCursor));
        enc.gains.forEach((g, i) => g.gain.linearRampToValueAtTime(v[i], at));
      }
    }
  }

  private play(n: TimedNote, when: number, offset: number, fade: number) {
    // Hors ligne, tout est programmé d'un coup et tick() ne tourne pas : on oublie
    // ici les voix finies avant celle-ci, sinon le plafond compterait toutes les
    // notes de la fenêtre. (En direct, tick() s'en charge, au temps présent : une
    // voix qui sonne encore doit rester connue de flush().)
    if (this.offline) this.active = this.active.filter((v) => v.end > when);
    if (this.active.length >= MAX_VOICES) {
      this.dropped++;
      return;
    }
    const inst = INSTRUMENTS[n.inst] as Instrument<unknown>;
    const voice = inst.build(this.ctx, this.shared, {
      freq: n.freq,
      vel: n.vel,
      dur: n.dur,
      p: n.params,
      when,
      offset,
      fade,
      seed: n.id,
    });
    const kill = this.ctx.createGain();
    voice.output.connect(kill);
    kill.connect(
      n.source
        ? this.lane('dry', n.layer, this.encoders.get(n.source)!.input, n.source)
        : this.lane('dry', n.layer, this.sum),
    );
    if (n.wet > 0) this.send(kill, n.wet, this.lane('wet', n.layer, this.reverbIn));
    if (n.echo > 0) this.send(kill, n.echo, this.lane('echo', n.layer, this.echoIn));
    // En direct, on débranche la voix finie pour libérer ses nœuds. Hors ligne,
    // le contexte entier est jeté après le rendu : inutile.
    if (!this.offline) voice.sources[0].onended = () => kill.disconnect();
    this.active.push({ kill, sources: voice.sources, start: when, end: when + (n.end - n.start - offset), source: n.source });
  }

  private send(from: AudioNode, level: number, to: AudioNode) {
    const g = this.ctx.createGain();
    g.gain.value = level;
    from.connect(g).connect(to);
  }

  /** Couloir d'une couche vers une destination ; porte le muet/solo. */
  private lane(kind: string, layer: string, dest: AudioNode, source = ''): GainNode {
    const key = `${kind}|${layer}|${source}`;
    let lane = this.lanes.get(key);
    if (!lane) {
      const node = this.ctx.createGain();
      node.gain.value = this.audible(layer) ? 1 : 0;
      node.connect(dest);
      lane = { layer, node };
      this.lanes.set(key, lane);
    }
    return lane.node;
  }

  // --- Studio ---------------------------------------------------------------------------

  private audible(layer: string): boolean {
    const states = [...this.layerState.values()];
    const s = this.layerState.get(layer);
    if (!s) return true;
    return states.some((x) => x.solo) ? s.solo : !s.mute;
  }

  setLayer(layer: string, change: Partial<LayerState>) {
    const s = this.layerState.get(layer);
    if (!s) return;
    Object.assign(s, change);
    const now = this.ctx.currentTime;
    for (const lane of this.lanes.values()) lane.node.gain.setTargetAtTime(this.audible(lane.layer) ? 1 : 0, now, 0.02);
  }

  /** Crête et niveau efficace de la sortie, par canal, sur les ~43 dernières ms. */
  meter(): Array<{ peak: number; rms: number }> {
    return this.analysers.map((a) => {
      a.getFloatTimeDomainData(this.meterBuffer);
      let peak = 0;
      let sum = 0;
      for (const v of this.meterBuffer) {
        peak = Math.max(peak, Math.abs(v));
        sum += v * v;
      }
      return { peak, rms: Math.sqrt(sum / this.meterBuffer.length) };
    });
  }

  /** Voix qui sonnent en ce moment. */
  get voices() {
    const now = this.ctx.currentTime;
    return this.active.filter((v) => v.start <= now).length;
  }

  /** Sources qui portent au moins une voix en ce moment. */
  activeSources(): Set<SourceId> {
    const now = this.ctx.currentTime;
    const out = new Set<SourceId>();
    for (const v of this.active) if (v.source && v.start <= now) out.add(v.source);
    return out;
  }

  /**
   * Orientation de la tête (quaternion, dans les axes du monde). Mise à jour à
   * chaque image : en VR, le champ sonore reste fixe dans le monde quand la
   * tête tourne. `at` : fin de la rampe, en temps du contexte audio (par
   * défaut, dans HEAD_RAMP secondes ; donné explicitement hors ligne).
   */
  setHead(q: { x: number; y: number; z: number; w: number }, at?: number) {
    const f = rotate(q, 0, 0, -1);
    this.heading = Math.atan2(f.x, -f.z);
    if (at === undefined) {
      // En direct : rien tant que le son ne tourne pas (le temps audio est figé,
      // les événements s'empileraient), ni pour une rotation imperceptible.
      if (this.ctx.state !== 'running') return;
      const h = this.headQ;
      if (h && Math.abs(h.x * q.x + h.y * q.y + h.z * q.z + h.w * q.w) > Math.cos(HEAD_EPS / 2)) return;
    }
    const end = at ?? this.ctx.currentTime + HEAD_RAMP;
    this.headQ = { x: q.x, y: q.y, z: q.z, w: q.w };
    const start = end - HEAD_RAMP;
    // Après une pause de la tête ou un blocage du fil principal, la rampe
    // partirait du dernier point programmé, dans le passé, et sauterait d'un
    // coup de tout l'angle parcouru : on la fait partir de maintenant.
    const anchor = this.headEnd < start;
    const k = ORDER1 / SPEAKERS.length;
    SPEAKERS.forEach((u, i) => {
      // Direction du haut-parleur virtuel, ramenée dans les axes du monde.
      const w = rotate(q, u.x, u.y, u.z);
      [w.x, w.y, w.z].forEach((c, j) => {
        const g = this.decoders[i][j].gain;
        const slot = i * 3 + j;
        if (anchor) g.setValueAtTime(this.decoderValues[slot], start);
        g.linearRampToValueAtTime(k * c, end);
        this.decoderValues[slot] = k * c;
      });
    });
    this.headEnd = end;
  }
}
