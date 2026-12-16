// Mesure du temps GPU et qualité automatique.

/** Chronomètre GPU (EXT_disjoint_timer_query_webgl2). Résultats lus en différé, sans bloquer. */
export class GpuTimer {
  readonly available: boolean;
  private gl: WebGL2RenderingContext;
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  /** Dernières mesures terminées, en ms. */
  readonly samples: number[] = [];

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.available = this.ext !== null;
  }

  private syncStart = 0;
  private pixel = new Uint8Array(4);

  /**
   * Repli sans extension : chrono mural autour d'un readPixels qui force le GPU
   * à finir. Bloque le pipeline, donc à réserver au mode bench (jamais en VR).
   */
  beginSync() {
    this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, this.pixel);
    this.syncStart = performance.now();
  }

  endSync() {
    this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, this.pixel);
    const ms = performance.now() - this.syncStart;
    this.samples.push(ms);
    if (this.samples.length > 1500) this.samples.shift();
    return ms;
  }

  begin() {
    if (!this.ext || this.active || this.pending.length > 4) return;
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  end() {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** À appeler une fois par image : récupère les requêtes terminées. */
  poll(): number[] {
    const done: number[] = [];
    if (!this.ext) return done;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      if (!disjoint) done.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
    for (const ms of done) {
      this.samples.push(ms);
      if (this.samples.length > 1500) this.samples.shift();
    }
    return done;
  }
}

/**
 * Ajuste le nombre d'itérations de raymarching pour tenir le budget d'image.
 * Hystérésis volontaire : on baisse vite (une image ratée se voit), on remonte
 * lentement (pas d'oscillation visible de la qualité).
 */
export class AutoQuality {
  steps: number;
  private ema = 0;
  private overFor = 0;
  private underFor = 0;

  constructor(
    private readonly maxSteps: number,
    private readonly minSteps = 24,
  ) {
    this.steps = maxSteps;
  }

  /** frameMs : temps GPU (ou intervalle entre images) ; budgetMs : 1000 / fréquence. */
  update(frameMs: number, budgetMs: number, dtSec: number): number {
    this.ema = this.ema === 0 ? frameMs : this.ema * 0.9 + frameMs * 0.1;

    if (this.ema > budgetMs * 0.9) {
      this.overFor += dtSec;
      this.underFor = 0;
    } else if (this.ema < budgetMs * 0.65) {
      this.underFor += dtSec;
      this.overFor = 0;
    } else {
      this.overFor = this.underFor = 0;
    }

    if (this.overFor > 0.5 && this.steps > this.minSteps) {
      this.steps = Math.max(this.minSteps, Math.round(this.steps * 0.85));
      this.overFor = 0;
      this.ema = budgetMs * 0.8; // laisser le temps à la mesure de refléter la baisse
    } else if (this.underFor > 3 && this.steps < this.maxSteps) {
      this.steps = Math.min(this.maxSteps, this.steps + 4);
      this.underFor = 0;
    }
    return this.steps;
  }

  get smoothedMs() {
    return this.ema;
  }

  /** Vrai si on est au minimum d'itérations et toujours trop lent : il faut baisser ?scale. */
  starved(budgetMs: number) {
    return this.steps <= this.minSteps && this.ema > budgetMs * 0.9;
  }
}
