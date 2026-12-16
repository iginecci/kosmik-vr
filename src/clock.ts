// Horloge maîtresse de la pièce, en secondes de partition.
//
// Référence : l'horloge audio (AudioContext.currentTime), pour que l'image et la
// musique ne dérivent jamais l'une par rapport à l'autre. Tant que le son n'a
// pas démarré (pas encore de clic), elle se rabat sur l'horloge murale : l'aperçu
// reste animé, puis bascule sans saut quand le son démarre.
//
// L'horloge audio n'avance que par blocs de 128 échantillons (~2,7 ms). Lue
// telle quelle à 90 images/s, elle ferait trembler tous les mouvements. tick()
// avance donc au rythme de l'horloge murale et ne se sert de l'horloge audio
// que pour corriger doucement la dérive.

export class Clock {
  playing = true;
  private offset: number; // temps de partition au moment de l'ancrage
  private anchor = 0; // valeur de la source au moment de l'ancrage
  private usingAudio = false;
  private estimate: number;
  private lastWall = performance.now() / 1000;
  private seekListeners: Array<(t: number) => void> = [];

  constructor(
    private readonly ctx: AudioContext,
    startAt = 0,
  ) {
    this.offset = this.estimate = Math.max(0, startAt);
    this.anchor = this.sourceNow();
  }

  /** Retard entre l'horloge audio et ce qu'on entend réellement. */
  private latency() {
    return this.ctx.outputLatency || this.ctx.baseLatency || 0;
  }

  private sourceNow() {
    return this.usingAudio ? this.ctx.currentTime - this.latency() : performance.now() / 1000;
  }

  /** À appeler une fois par image. Renvoie le temps de partition, lissé. */
  tick(): number {
    const wall = performance.now() / 1000;
    const dt = wall - this.lastWall;
    this.lastWall = wall;

    const audio = this.ctx.state === 'running';
    if (audio !== this.usingAudio) {
      // Changement de source : on ré-ancre à l'instant courant, sans saut.
      this.offset = this.estimate;
      this.usingAudio = audio;
      this.anchor = this.sourceNow();
    }
    if (!this.playing) return this.estimate;

    const target = this.offset + (this.sourceNow() - this.anchor);
    const advanced = this.estimate + dt;
    const error = target - advanced;
    // Gros écart (onglet en veille, saut) : on recale. Sinon, correction douce.
    this.estimate = Math.abs(error) > 0.05 ? target : advanced + error * 0.1;
    return this.estimate;
  }

  get time() {
    return this.estimate;
  }

  /**
   * Instant de l'horloge audio auquel programmer un événement de la partition.
   * null si le son ne tourne pas ou si la pièce est en pause.
   */
  toContextTime(partitionTime: number): number | null {
    if (!this.usingAudio || !this.playing) return null;
    return this.anchor + this.latency() + (partitionTime - this.offset);
  }

  play() {
    if (this.playing) return;
    this.anchor = this.sourceNow();
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.estimate;
    this.playing = false;
  }

  seek(t: number) {
    this.offset = this.estimate = Math.max(0, t);
    this.anchor = this.sourceNow();
    for (const cb of this.seekListeners) cb(this.estimate);
  }

  /** Prévenu à chaque saut : le moteur musical devra reprogrammer ses événements. */
  onSeek(cb: (t: number) => void) {
    this.seekListeners.push(cb);
  }
}
